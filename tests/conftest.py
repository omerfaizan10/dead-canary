import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
for p in (ROOT / "service", ROOT / "replayer", ROOT / "training", ROOT / "bench"):
    sys.path.insert(0, str(p))

MODELS = ROOT / "artifacts" / "models"
SKLEARN = ROOT / "artifacts" / "sklearn"
REPLAY = ROOT / "data" / "replay" / "replay.csv"
