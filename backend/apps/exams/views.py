from django.db.models import Prefetch, QuerySet
from rest_framework import mixins, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import APIException, ValidationError
from rest_framework.pagination import PageNumberPagination
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from . import services
from .fixed import build_fixed_exams
from .models import ExamAttempt, ExamItem
from .serializers import (
    AnswerSerializer,
    ExamAttemptSerializer,
    ExamAttemptSummarySerializer,
    ExamCreateSerializer,
    ExamListFilterSerializer,
    ExamRuleSerializer,
    FixedExamQuerySerializer,
    SubmitSerializer,
)


class Conflict(APIException):
    status_code = status.HTTP_409_CONFLICT
    default_code = "conflict"


def _raise_api_error(exc: services.ExamError) -> None:
    if isinstance(exc, services.ExamClosedError):
        raise Conflict(str(exc)) from exc
    raise ValidationError({"detail": str(exc)}) from exc


class ExamRuleListView(APIView):
    def get(self, request: Request) -> Response:
        return Response(ExamRuleSerializer.all_rules())


class ExamViewSet(
    mixins.CreateModelMixin,
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    viewsets.GenericViewSet,
):
    """
    - `POST /exams/` `{license_class, fixed_exam?}`: tạo đề ngẫu nhiên theo hạng, hoặc đề cố định số `fixed_exam`
    - `GET /exams/fixed/?license_class=C1`: các đề cố định của hạng, kèm kết quả của người dùng
    - `GET /exams/?license_class=C1&fixed_exam=5`: lịch sử thi của người dùng, lọc theo hạng / đề cố định (tuỳ chọn)
    - `GET /exams/answered/`: đáp án gần nhất của người dùng cho từng câu đã trả lời trong các bài đã nộp
    - `GET /exams/{id}/`: đề thi; đáp án chỉ trả về sau khi đã nộp bài
    - `PUT /exams/{id}/answers/` `{question, position}`: lưu một đáp án (tự động lưu)
    - `POST /exams/{id}/submit/` `{answers?: [{question, position}]}`: nộp bài và chấm điểm
    """

    lookup_value_regex = r"[0-9a-f-]{36}"
    pagination_class = PageNumberPagination

    def get_queryset(self) -> QuerySet[ExamAttempt]:
        # Scoped to the current user: other users' attempts are a plain 404.
        return ExamAttempt.objects.filter(user=self.request.user)

    def filter_queryset(self, queryset: QuerySet[ExamAttempt]) -> QuerySet[ExamAttempt]:
        if self.action != "list":
            return queryset
        filters = ExamListFilterSerializer(data=self.request.query_params)
        filters.is_valid(raise_exception=True)
        return queryset.filter(**filters.validated_data)

    def get_serializer_class(self):
        if self.action == "list":
            return ExamAttemptSummarySerializer
        if self.action == "create":
            return ExamCreateSerializer
        return ExamAttemptSerializer

    def get_throttles(self):
        if self.action == "create":
            self.throttle_scope = "exam_create"
            return [ScopedRateThrottle()]
        return super().get_throttles()

    def list(self, request: Request, *args, **kwargs) -> Response:
        services.finalize_expired_for_user(request.user)
        return super().list(request, *args, **kwargs)

    def create(self, request: Request, *args, **kwargs) -> Response:
        serializer = ExamCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            attempt = services.create_attempt(
                request.user, serializer.validated_data["license_class"], serializer.validated_data["fixed_exam"]
            )
        except services.ExamError as exc:
            _raise_api_error(exc)
        return Response(self._detail(attempt.pk), status=status.HTTP_201_CREATED)

    def retrieve(self, request: Request, *args, **kwargs) -> Response:
        attempt = services.finalize_if_expired(self.get_object())
        return Response(self._detail(attempt.pk))

    @action(detail=False, methods=["get"])
    def fixed(self, request: Request) -> Response:
        query = FixedExamQuerySerializer(data=request.query_params)
        query.is_valid(raise_exception=True)
        license_class = query.validated_data["license_class"]
        exams = build_fixed_exams(license_class)
        if not exams:
            return Response([])

        services.finalize_expired_for_user(request.user)
        stats: dict[int, dict] = {}
        for number, status_, score, passed in (
            self.get_queryset()
            .filter(license_class=license_class, fixed_exam__isnull=False)
            .order_by("started_at")
            .values_list("fixed_exam", "status", "score", "passed")
        ):
            s = stats.setdefault(number, {"attempts": 0, "best_score": None, "last_passed": None})
            if status_ != ExamAttempt.Status.SUBMITTED:
                continue
            s["attempts"] += 1
            s["best_score"] = max(s["best_score"] or 0, score or 0)
            s["last_passed"] = passed  # ordered oldest first, so the last row wins

        empty = {"attempts": 0, "best_score": None, "last_passed": None}
        return Response(
            [
                {
                    "number": i,
                    "total_questions": len(exam),
                    "critical_count": sum(q.critical for q in exam),
                    **stats.get(i, empty),
                }
                for i, exam in enumerate(exams, start=1)
            ]
        )

    @action(detail=False, methods=["get"])
    def answered(self, request: Request) -> Response:
        services.finalize_expired_for_user(request.user)
        rows = (
            ExamItem.objects.filter(
                attempt__user=request.user,
                attempt__status=ExamAttempt.Status.SUBMITTED,
                selected_position__isnull=False,
            )
            # Postgres DISTINCT ON: one row per question, the most recently submitted answer.
            .order_by("question__number", "-attempt__submitted_at")
            .distinct("question__number")
            .values_list(
                "question__number", "question__chapter__number", "selected_position", "is_correct", "attempt__submitted_at"
            )
        )
        return Response(
            [
                {
                    "question": number,
                    "chapter": chapter,
                    "position": position,
                    "correct": bool(correct),
                    "answered_at": answered_at,
                }
                for number, chapter, position, correct, answered_at in rows
            ]
        )

    @action(detail=True, methods=["put"])
    def answers(self, request: Request, pk: str | None = None) -> Response:
        serializer = AnswerSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            services.save_answers(
                self.get_object(), {serializer.validated_data["question"]: serializer.validated_data["position"]}
            )
        except services.ExamError as exc:
            _raise_api_error(exc)
        return Response(status=status.HTTP_204_NO_CONTENT)

    @action(detail=True, methods=["post"])
    def submit(self, request: Request, pk: str | None = None) -> Response:
        serializer = SubmitSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            attempt = services.submit(self.get_object(), serializer.as_dict())
        except services.ExamError as exc:
            _raise_api_error(exc)
        return Response(self._detail(attempt.pk))

    def _detail(self, pk) -> dict:
        attempt = self.get_queryset().prefetch_related(
            Prefetch("items", queryset=ExamItem.objects.select_related("question").prefetch_related("question__options"))
        ).get(pk=pk)
        return ExamAttemptSerializer(attempt).data
