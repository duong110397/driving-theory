"""Fixed practice exams ("bộ đề cố định").

A license class listed in `FIXED_EXAM_COUNTS` gets a numbered set of exams that together cover every
question of its pool at least once, so a learner who passes all of them has seen the whole bank.

Covering the pool takes more than the official structure allows: a C1 exam has a single critical
question while the bank has 60, so 20 official-shape exams cannot reach them all. Coverage wins:
1. Questions are grouped (critical, then each chapter section) and each group is shuffled.
2. The groups are dealt round-robin over the exams, which spreads every group evenly
   (for C1: 30 questions per exam, 3 of them critical).
3. The remaining slots are filled with repeats from the section furthest below its official count,
   using the least-repeated questions first.

The result is deterministic: it depends only on the question bank and `SEED_VERSION`, so "Đề 5" is
the same exam for everyone and on every request. Changing the algorithm or the seed reshuffles the
sets; attempts already taken keep their own questions (they are copied into ExamItem).
"""

import random
from dataclasses import dataclass

from apps.questions.models import Question

from .rules import EXAM_RULES, ExamRule, LicenseClass

FIXED_EXAM_COUNTS: dict[str, int] = {LicenseClass.C1: 20}
SEED_VERSION = 1

_CRITICAL = "critical"


class FixedExamConfigurationError(RuntimeError):
    """The pool cannot be split as configured (e.g. more questions than the exams can hold)."""


@dataclass(frozen=True)
class FixedQuestion:
    question_id: int
    number: int
    critical: bool


def fixed_exam_count(license_class: str) -> int:
    return FIXED_EXAM_COUNTS.get(license_class, 0)


def build_fixed_exams(license_class: str) -> list[list[FixedQuestion]]:
    """All fixed exams of a class, each sorted by question number; empty if the class has none."""
    count = fixed_exam_count(license_class)
    if not count:
        return []
    rule = EXAM_RULES[license_class]
    question_set = rule.question_set
    rows = (
        Question.objects.filter(question_set.pool())
        .order_by("number")
        .values_list("id", "number", "chapter__number", question_set.critical_field)
    )

    # Group keys: _CRITICAL, or the index of the section that holds the question's chapter.
    groups: dict[object, list[FixedQuestion]] = {}
    for question_id, number, chapter, critical in rows:
        key = _CRITICAL if critical else _section_of(rule, chapter)
        groups.setdefault(key, []).append(FixedQuestion(question_id, number, bool(critical)))

    total = sum(len(g) for g in groups.values())
    if total == 0:
        raise FixedExamConfigurationError(f"{license_class}: the question bank is empty")
    if total > count * rule.total_questions:
        raise FixedExamConfigurationError(
            f"{license_class}: {total} questions do not fit in {count} exams of {rule.total_questions}"
        )

    rng = random.Random(f"{license_class}:{SEED_VERSION}")
    # A fixed group order (critical first, then sections) keeps the deal reproducible.
    order = sorted(groups, key=lambda k: (-1 if k == _CRITICAL else k))
    for key in order:
        rng.shuffle(groups[key])
    # Shuffled position, used to break ties between equally-used repeat candidates.
    rank = {q.question_id: i for key in order for i, q in enumerate(groups[key])}

    exams: list[list[FixedQuestion]] = [[] for _ in range(count)]
    keys_in_exam: list[dict[object, int]] = [{} for _ in range(count)]
    uses: dict[int, int] = {}
    deal = [(key, q) for key in order for q in groups[key]]
    for i, (key, question) in enumerate(deal):
        k = i % count
        exams[k].append(question)
        keys_in_exam[k][key] = keys_in_exam[k].get(key, 0) + 1
        uses[question.question_id] = 1

    # Official count per group; repeats never add critical questions beyond the official one.
    target = {i: s.count for i, s in enumerate(rule.sections) if not s.critical}
    for k, exam in enumerate(exams):
        present = {q.question_id for q in exam}
        while len(exam) < rule.total_questions:
            candidates = [key for key in target if any(q.question_id not in present for q in groups.get(key, []))]
            if not candidates:
                raise FixedExamConfigurationError(f"{license_class}: not enough questions to fill exam {k + 1}")
            key = max(candidates, key=lambda c: (target[c] - keys_in_exam[k].get(c, 0), -c))
            question = min(
                (q for q in groups[key] if q.question_id not in present),
                key=lambda q: (uses[q.question_id], rank[q.question_id]),
            )
            exam.append(question)
            present.add(question.question_id)
            keys_in_exam[k][key] = keys_in_exam[k].get(key, 0) + 1
            uses[question.question_id] += 1

    return [sorted(exam, key=lambda q: q.number) for exam in exams]


def _section_of(rule: ExamRule, chapter: int) -> int:
    for i, section in enumerate(rule.sections):
        if not section.critical and chapter in section.chapters:
            return i
    raise FixedExamConfigurationError(f"chapter {chapter} is not part of any exam section")
