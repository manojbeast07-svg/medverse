"""Build the Heart Explorer presentation for a segmented dataset and print where to open it.

Usage: python scripts/present.py [--dataset ID] [--api http://127.0.0.1:8000]
       python scripts/present.py --bundle FOLDER [--dataset ID]
Without --dataset it uses the newest dataset that has a 3D scene.
--bundle writes a static site with every presentation built so far, --dataset's (or the newest)
opening first. Host that folder anywhere; build the page first with npm run build in
frontend/heart-explorer.
"""

import argparse
import sys
from pathlib import Path

from demo import call, wait

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))  # for backend.presentation


def make_bundle(api: str, out_dir: Path, first: str | None) -> None:
    from backend.presentation import bundle

    page = ROOT / "frontend" / "heart-explorer" / "dist" / "index.html"
    if not page.exists():
        raise SystemExit("Build the page first: cd frontend/heart-explorer && npm install && npm run build")
    ready = [dataset for dataset in call(api, "GET", "/api/datasets") if dataset.get("presentation")]
    if not ready:
        raise SystemExit("No presentation yet: run this script without --bundle first")
    ready.sort(key=lambda dataset: dataset["presentation"]["created_at"], reverse=True)
    if first:
        ready.sort(key=lambda dataset: dataset["id"] != first)
    folders = [ROOT / "data" / "processed" / dataset["id"] / "presentation" for dataset in ready]
    for patient in bundle(page.read_text(), folders, out_dir):
        print(f"  {patient['title']}: {patient['base']}")
    print(f"Static site in {out_dir}: serve the folder from any web host and open index.html")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--dataset", help="dataset id; defaults to the newest one with a 3D scene")
    parser.add_argument("--api", default="http://127.0.0.1:8000")
    parser.add_argument("--bundle", type=Path, help="write a static site with every presentation to this new folder")
    args = parser.parse_args()
    if args.bundle:
        make_bundle(args.api, args.bundle, args.dataset)
        return

    dataset_id = args.dataset
    if not dataset_id:
        ready = [dataset for dataset in call(args.api, "GET", "/api/datasets") if dataset.get("scene")]
        if not ready:
            raise SystemExit("No segmented dataset yet: run scripts/demo.py first")
        dataset_id = ready[-1]["id"]
    print(f"Building the presentation for dataset {dataset_id}")
    job = wait(args.api, call(args.api, "POST", f"/api/datasets/{dataset_id}/presentation"))
    print(f"Open {args.api}{job['result']['url']}")


if __name__ == "__main__":
    main()
