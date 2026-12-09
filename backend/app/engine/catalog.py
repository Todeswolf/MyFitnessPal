"""Exercise catalogue, gym slots and bodyweight progression ladders.

Design notes (see docs/ALGORITHMS.md):

* Gym exercises are *loaded*: their state is an estimated 1RM (e1RM) in kg.
* Home exercises are *bodyweight ladders*: each variation has an effective-load
  factor ``bw_factor`` (fraction of body mass that is moved). Where published
  values exist they are used (push-up family: Ebben et al. 2011, Suprak et al.
  2011); the rest are explicit heuristics that the Kalman filter compensates
  for, because the filter tracks *capacity*, not the factors.
* Holds (planks) use a separate, simple time-based model.
"""

from __future__ import annotations

from dataclasses import dataclass, field


@dataclass(frozen=True)
class Exercise:
    id: str
    name: str
    kind: str  # "loaded" | "bodyweight" | "hold"
    pattern: str
    cues: tuple[str, ...] = ()
    increment_kg: float = 2.5
    per_hand: bool = False
    family: str | None = None
    bw_factor: float | None = None
    impact: bool = False
    needs: str | None = None  # household item required, shown in UI


# --------------------------------------------------------------------------
# Gym (loaded) exercises
# --------------------------------------------------------------------------
_GYM = [
    Exercise("back_squat", "Kniebeuge (Langhantel)", "loaded", "squat",
             ("Brust hoch, Knie folgen den Zehen", "Tiefe so weit sauber möglich")),
    Exercise("goblet_squat", "Goblet Squat (Kurzhantel)", "loaded", "squat",
             ("Hantel vor der Brust", "Ellbogen zwischen die Knie"), increment_kg=2.0),
    Exercise("leg_press", "Beinpresse", "loaded", "squat",
             ("Rücken bleibt am Polster", "Knie nicht durchstrecken"), increment_kg=5.0),
    Exercise("hack_squat", "Hackenschmidt-Kniebeuge", "loaded", "squat",
             ("Volle kontrollierte Tiefe",), increment_kg=5.0),

    Exercise("trap_bar_deadlift", "Kreuzheben (Trap Bar)", "loaded", "hinge",
             ("Neutraler Rücken", "Boden wegdrücken")),
    Exercise("deadlift", "Kreuzheben (Langhantel)", "loaded", "hinge",
             ("Stange nah am Körper", "Neutraler Rücken")),
    Exercise("romanian_deadlift", "Rumänisches Kreuzheben", "loaded", "hinge",
             ("Hüfte nach hinten schieben", "Dehnung in den Beinbeugern")),
    Exercise("hip_thrust", "Hip Thrust (Langhantel/Maschine)", "loaded", "hinge",
             ("Kinn zur Brust", "Oben Gesäß anspannen")),
    Exercise("leg_curl", "Beinbeuger-Maschine", "loaded", "hinge",
             ("Langsam ablassen",), increment_kg=5.0),

    Exercise("bench_press", "Bankdrücken (Langhantel)", "loaded", "h_push",
             ("Schulterblätter zurück", "Füße fest am Boden")),
    Exercise("db_bench_press", "Bankdrücken (Kurzhanteln)", "loaded", "h_push",
             ("Kontrolliert tief",), increment_kg=2.0, per_hand=True),
    Exercise("machine_chest_press", "Brustpresse (Maschine)", "loaded", "h_push",
             ("Schultern unten lassen",), increment_kg=5.0),

    Exercise("overhead_press", "Schulterdrücken (Langhantel, stehend)", "loaded", "v_push",
             ("Gesäß fest", "Stange über dem Mittelfuß")),
    Exercise("db_shoulder_press", "Schulterdrücken (Kurzhanteln, sitzend)", "loaded", "v_push",
             ("Kein Hohlkreuz",), increment_kg=2.0, per_hand=True),
    Exercise("machine_shoulder_press", "Schulterpresse (Maschine)", "loaded", "v_push",
             (), increment_kg=5.0),

    Exercise("cable_row", "Rudern am Kabel (sitzend)", "loaded", "h_pull",
             ("Brust raus, Ellbogen nach hinten",), increment_kg=5.0),
    Exercise("chest_supported_row", "Rudern brustgestützt (Kurzhanteln)", "loaded", "h_pull",
             ("Schulterblätter zusammen",), increment_kg=2.0, per_hand=True),
    Exercise("machine_row", "Rudermaschine (Hammer)", "loaded", "h_pull", (), increment_kg=5.0),

    Exercise("lat_pulldown", "Latzug", "loaded", "v_pull",
             ("Ellbogen zur Hüfte", "Nicht zurücklehnen"), increment_kg=5.0),
    Exercise("neutral_pulldown", "Latzug (enger Neutralgriff)", "loaded", "v_pull", (), increment_kg=5.0),

    Exercise("db_split_squat", "Bulgarian Split Squat (Kurzhanteln)", "loaded", "single_leg",
             ("Oberkörper leicht nach vorn",), increment_kg=2.0, per_hand=True),
    Exercise("db_lunge", "Ausfallschritte (Kurzhanteln)", "loaded", "single_leg",
             (), increment_kg=2.0, per_hand=True),
    Exercise("step_up_db", "Step-ups (Kurzhanteln)", "loaded", "single_leg",
             (), increment_kg=2.0, per_hand=True),

    Exercise("pallof_press", "Pallof Press (Kabel)", "loaded", "core",
             ("Becken stabil, nicht verdrehen",), increment_kg=2.5),
    Exercise("cable_crunch", "Kabel-Crunch", "loaded", "core", (), increment_kg=5.0),
]

# --------------------------------------------------------------------------
# Home bodyweight ladders, ordered easy -> hard.
# --------------------------------------------------------------------------
_BW = [
    # Push: Ebben 2011 (push-up 64 %, knee 49 %, feet elevated 61 cm ~74 %),
    # Suprak 2011 (incline values). Wall/archer are heuristics.
    Exercise("pushup_wall", "Liegestütz an der Wand", "bodyweight", "h_push",
             ("Körper gerade",), family="push", bw_factor=0.20),
    Exercise("pushup_incline_table", "Liegestütz erhöht (Tisch)", "bodyweight", "h_push",
             ("Hände auf stabiler Tischkante",), family="push", bw_factor=0.41, needs="stabiler Tisch"),
    Exercise("pushup_knee", "Knieliegestütz", "bodyweight", "h_push",
             ("Hüfte gestreckt",), family="push", bw_factor=0.49),
    Exercise("pushup_incline_chair", "Liegestütz erhöht (Stuhl/Sofa)", "bodyweight", "h_push",
             (), family="push", bw_factor=0.55),
    Exercise("pushup", "Liegestütz", "bodyweight", "h_push",
             ("Ellbogen ~45°", "Brust bis knapp über den Boden"), family="push", bw_factor=0.64),
    Exercise("pushup_decline", "Liegestütz Füße erhöht", "bodyweight", "h_push",
             ("Füße auf Stuhl/Sofa",), family="push", bw_factor=0.74),
    Exercise("pushup_archer", "Archer-Liegestütz", "bodyweight", "h_push",
             ("Ein Arm arbeitet, einer stützt",), family="push", bw_factor=0.85),

    # Squat / single-leg: heuristic factors.
    Exercise("squat_bw", "Kniebeuge (Körpergewicht)", "bodyweight", "squat",
             (), family="squat", bw_factor=0.50),
    Exercise("split_squat", "Split Squat", "bodyweight", "squat",
             ("Hinteres Knie zum Boden",), family="squat", bw_factor=0.62),
    Exercise("reverse_lunge", "Ausfallschritt rückwärts", "bodyweight", "squat",
             (), family="squat", bw_factor=0.66),
    Exercise("bulgarian_split_squat", "Bulgarian Split Squat (Stuhl)", "bodyweight", "squat",
             ("Hinterer Fuß auf Stuhl/Sofa",), family="squat", bw_factor=0.78),
    Exercise("bulgarian_split_squat_tempo", "Bulgarian Split Squat 3-1-1 Tempo", "bodyweight", "squat",
             ("3 s ablassen, 1 s Pause",), family="squat", bw_factor=0.86),
    Exercise("skater_squat", "Skater Squat", "bodyweight", "squat",
             (), family="squat", bw_factor=0.94),
    Exercise("pistol_box", "Pistol Squat auf Box/Sofa", "bodyweight", "squat",
             (), family="squat", bw_factor=1.00),

    # Hinge: heuristic factors.
    Exercise("glute_bridge", "Glute Bridge", "bodyweight", "hinge",
             (), family="hinge", bw_factor=0.35),
    Exercise("hip_thrust_sofa", "Hip Thrust (Schultern auf Sofa)", "bodyweight", "hinge",
             (), family="hinge", bw_factor=0.45),
    Exercise("single_leg_bridge", "Einbeinige Glute Bridge", "bodyweight", "hinge",
             (), family="hinge", bw_factor=0.55),
    Exercise("towel_leg_curl", "Beinbeuger-Slides (Handtuch)", "bodyweight", "hinge",
             ("Glatter Boden, Hüfte oben",), family="hinge", bw_factor=0.62),
    Exercise("single_leg_hip_thrust", "Einbeiniger Hip Thrust (Sofa)", "bodyweight", "hinge",
             (), family="hinge", bw_factor=0.70),
    Exercise("nordic_negative", "Nordic Curl exzentrisch (Füße unter Sofa)", "bodyweight", "hinge",
             ("Nur langsam ablassen", "Mit Händen abfangen"), family="hinge", bw_factor=0.90),

    # Pull without equipment is the weak spot; door/table rows need sturdy
    # fixtures. Heuristic factors.
    Exercise("prone_ytw", "Y-T-W Raises (Bauchlage)", "bodyweight", "h_pull",
             ("Daumen nach oben",), family="pull", bw_factor=0.15),
    Exercise("door_towel_row", "Türrudern (Handtuch um Klinke)", "bodyweight", "h_pull",
             ("Tür muss sicher geschlossen sein", "Steiler = leichter"), family="pull",
             bw_factor=0.35, needs="Tür + Handtuch"),
    Exercise("table_row_bent", "Tischrudern Knie gebeugt", "bodyweight", "h_pull",
             ("Nur unter sehr stabilem Tisch!",), family="pull", bw_factor=0.50, needs="stabiler Tisch"),
    Exercise("table_row", "Tischrudern Beine gestreckt", "bodyweight", "h_pull",
             (), family="pull", bw_factor=0.60, needs="stabiler Tisch"),
    Exercise("table_row_elevated", "Tischrudern Füße erhöht", "bodyweight", "h_pull",
             (), family="pull", bw_factor=0.70, needs="stabiler Tisch"),

    # Core holds (time-based model).
    Exercise("plank_knee", "Unterarmstütz auf Knien", "hold", "core", (), family="core"),
    Exercise("plank", "Unterarmstütz (Plank)", "hold", "core",
             ("Gesäß fest, Rippen runter",), family="core"),
    Exercise("plank_long_lever", "Plank mit Ellbogen vor dem Kopf", "hold", "core", (), family="core"),
    Exercise("plank_rkc", "RKC-Plank (maximale Spannung)", "hold", "core", (), family="core"),
    Exercise("hollow_hold", "Hollow Body Hold", "hold", "core", ("Lendenwirbel am Boden",), family="core"),
]

EXERCISES: dict[str, Exercise] = {e.id: e for e in _GYM + _BW}

FAMILIES: dict[str, list[str]] = {}
for _e in _BW:
    FAMILIES.setdefault(_e.family or "", []).append(_e.id)

FAMILY_NAMES = {"push": "Drücken", "squat": "Beine (Kniebeuge)", "hinge": "Hüfte/Beinbeuger",
                "pull": "Ziehen", "core": "Rumpf"}


@dataclass(frozen=True)
class Slot:
    id: str
    label: str
    options: tuple[str, ...]
    sets: int
    rep_min: int
    rep_max: int
    role: str  # "main" | "accessory"
    group: str  # recalibration group: lower | push | pull | core
    test: bool = False  # AMRAP-tested in benchmark week


GYM_SESSIONS: dict[str, list[Slot]] = {
    "gym_a": [
        Slot("a_squat", "Kniebeuge-Muster", ("back_squat", "goblet_squat", "leg_press", "hack_squat"),
             3, 5, 8, "main", "lower", test=True),
        Slot("a_hpush", "Horizontal drücken", ("bench_press", "db_bench_press", "machine_chest_press"),
             3, 5, 8, "main", "push", test=True),
        Slot("a_hpull", "Horizontal ziehen", ("cable_row", "chest_supported_row", "machine_row"),
             3, 8, 12, "accessory", "pull"),
        Slot("a_hinge", "Hüftstreckung", ("romanian_deadlift", "hip_thrust", "leg_curl"),
             2, 8, 12, "accessory", "lower"),
        Slot("a_core", "Rumpf", ("pallof_press", "cable_crunch"), 2, 10, 15, "accessory", "core"),
    ],
    "gym_b": [
        Slot("b_hinge", "Kreuzheben", ("trap_bar_deadlift", "deadlift", "romanian_deadlift", "hip_thrust"),
             3, 4, 7, "main", "lower", test=True),
        Slot("b_vpush", "Vertikal drücken", ("overhead_press", "db_shoulder_press", "machine_shoulder_press"),
             3, 6, 10, "main", "push", test=True),
        Slot("b_vpull", "Vertikal ziehen", ("lat_pulldown", "neutral_pulldown"),
             3, 8, 12, "accessory", "pull", test=True),
        Slot("b_single", "Einbeinig", ("db_split_squat", "db_lunge", "step_up_db"),
             2, 8, 12, "accessory", "lower"),
        Slot("b_core", "Rumpf", ("cable_crunch", "pallof_press"), 2, 10, 15, "accessory", "core"),
    ],
}

SLOTS: dict[str, Slot] = {s.id: s for ss in GYM_SESSIONS.values() for s in ss}


@dataclass(frozen=True)
class FamilySlot:
    family: str
    sets: int
    rep_min: int
    rep_max: int
    group: str
    superset: str  # pairing label, e.g. "A" -> performed alternating


# Home strength: antagonist supersets for time efficiency (Iversen et al. 2021).
HOME_STRENGTH: list[FamilySlot] = [
    FamilySlot("push", 3, 6, 20, "push", "A"),
    FamilySlot("pull", 3, 6, 20, "pull", "A"),
    FamilySlot("squat", 3, 6, 20, "lower", "B"),
    FamilySlot("hinge", 3, 6, 20, "lower", "B"),
    FamilySlot("core", 2, 0, 0, "core", "C"),
]

# Conditioning exercise pools (no equipment). Impact flag drives filtering.
HIIT_MOVES = [
    ("Marschieren mit hohen Knien", False),
    ("Kniebeuge + Wadenheben", False),
    ("Treppensteigen / Step-ups (Stufe)", False),
    ("Schattenboxen", False),
    ("Mountain Climber langsam", False),
    ("Hampelmann", True),
    ("Burpees", True),
    ("Sprungkniebeugen", True),
    ("Skippings", True),
]

# HIIT progression ladder: (rounds, work_s, rest_s). Target session RPE 7-8.
HIIT_LEVELS: list[tuple[int, int, int]] = [
    (6, 30, 60), (8, 30, 60), (8, 30, 45), (10, 30, 30),
    (12, 30, 30), (10, 40, 20), (12, 40, 20), (14, 40, 20),
]

ZONE2_MIN, ZONE2_MAX, ZONE2_STEP = 25, 60, 5

MOBILITY_ROUTINE = [
    "Katze-Kuh, 10×", "Hüftbeuger-Dehnung, 2×30 s/Seite", "Weltbeste Dehnung, 5×/Seite",
    "Brustwirbel-Rotation, 8×/Seite", "Tiefe Hocke halten, 2×30 s", "Ruhige Bauchatmung, 2 min",
]

WORKOUT_TYPES = {
    "gym_a": "Gym A – Kniebeuge & Drücken",
    "gym_b": "Gym B – Kreuzheben & Ziehen",
    "home_strength": "Home Kraft (Körpergewicht)",
    "hiit": "Home Intervalle (HIIT)",
    "zone2": "Ausdauer locker (Zone 2)",
    "recovery": "Erholung (Spaziergang + Mobility)",
    "bench_gym_a": "Benchmark Gym A",
    "bench_gym_b": "Benchmark Gym B",
    "bench_home": "Benchmark Home",
    "bench_cardio": "Benchmark Ausdauer",
}

BENCHMARK_FOR = {"gym_a": "bench_gym_a", "gym_b": "bench_gym_b",
                 "home_strength": "bench_home", "hiit": "bench_cardio", "zone2": "bench_cardio"}
BENCHMARK_TYPES = ("bench_gym_a", "bench_gym_b", "bench_home", "bench_cardio")

DEFAULT_SCHEDULE = {  # ISO weekday 0=Mon
    "0": "gym", "1": "hiit", "2": "home_strength", "3": "gym",
    "4": "zone2", "5": "home_strength", "6": "rest",
}
SCHEDULE_CHOICES = ("gym", "home_strength", "hiit", "zone2", "rest")


def default_slot_choices() -> dict[str, str]:
    return {s.id: s.options[0] for s in SLOTS.values()}


@dataclass
class Equipment:
    table: bool = False
    door: bool = True
    extras: dict = field(default_factory=dict)


def available(ex: Exercise, equipment: dict, low_impact: bool) -> bool:
    if low_impact and ex.impact:
        return False
    if ex.needs == "stabiler Tisch" and not equipment.get("table", False):
        return False
    if ex.needs == "Tür + Handtuch" and not equipment.get("door", True):
        return False
    return True


def catalog_payload() -> dict:
    return {
        "exercises": {e.id: {"name": e.name, "kind": e.kind, "pattern": e.pattern, "cues": list(e.cues),
                             "increment_kg": e.increment_kg, "per_hand": e.per_hand, "family": e.family,
                             "needs": e.needs}
                      for e in EXERCISES.values()},
        "slots": {s.id: {"label": s.label, "options": list(s.options), "role": s.role}
                  for s in SLOTS.values()},
        "families": FAMILIES,
        "family_names": FAMILY_NAMES,
        "workout_types": WORKOUT_TYPES,
        "schedule_choices": list(SCHEDULE_CHOICES),
    }
