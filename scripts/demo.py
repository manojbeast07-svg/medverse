"""Import a public cardiac CT through the API, run AI segmentation and print the results.

Usage: python scripts/demo.py [sample_id] [--dataset ID] [--api http://127.0.0.1:8000]
--dataset re-segments an existing dataset instead of importing the sample again.
"""

import argparse
import json
import time
import urllib.request


def call(api: str, method: str, path: str, payload=None):
    data = json.dumps(payload).encode() if payload is not None else None
    request = urllib.request.Request(api + path, data=data, method=method, headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(request, timeout=30) as response:
        return json.loads(response.read())


def wait(api: str, job: dict) -> dict:
    while job["status"] in ("queued", "running"):
        time.sleep(1)
        job = call(api, "GET", f"/api/jobs/{job['id']}")
        print(f"\r  {job['progress'] * 100:5.1f}%  {job['message'][:70]:70s}", end="", flush=True)
    print()
    if job["status"] != "done":
        raise SystemExit(f"Job failed: {job['message']}")
    return job


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("sample", nargs="?", default="slicerheart-4d-ct")
    parser.add_argument("--dataset", help="existing dataset id to segment instead of importing")
    parser.add_argument("--api", default="http://127.0.0.1:8000")
    args = parser.parse_args()

    if args.dataset:
        dataset = call(args.api, "GET", f"/api/datasets/{args.dataset}")
    else:
        print(f"Importing sample {args.sample}")
        imported = call(args.api, "POST", f"/api/samples/{args.sample}/import")
        dataset = imported["dataset"]
        wait(args.api, imported["job"])

    print(f"Segmenting dataset {dataset['id']} ({dataset['name']})")
    job = wait(args.api, call(args.api, "POST", f"/api/datasets/{dataset['id']}/segment", {"phases": "all"}))
    scene = job["result"]

    print(f"\nScene: {scene['usd_path']} ({scene['phases']} phase(s))")
    for structure in scene["structures"]:
        print(f"  {structure['name']:20s} {structure['volume_ml']:8.1f} mL")
    for key, values in scene["function"].items():
        print(
            f"  {key.replace('_', ' ').capitalize()}: EF {values['ejection_fraction_percent']}% "
            f"(EDV {values['edv_ml']} mL, ESV {values['esv_ml']} mL)"
        )


if __name__ == "__main__":
    main()
