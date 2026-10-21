"""Runpod serverless handler for the media worker.

Runs one Runpod job with the same Node code as the Cloudflare container:
the processing jobs of one file ({"jobIds": [...]}) or one bench plan.
"""

import json
import os
import subprocess
import tempfile
import time

import runpod

WORKER_STARTED_AT = int(time.time() * 1000)


def handler(job):
    with tempfile.TemporaryDirectory() as work_dir:
        input_file = os.path.join(work_dir, "input.json")
        output_file = os.path.join(work_dir, "output.json")
        with open(input_file, "w") as f:
            json.dump(job["input"], f)
        done = subprocess.run(
            ["node", "src/runpod-main.ts", input_file, output_file],
            cwd="/app",
            env={**os.environ, "BENCH_WORKER_STARTED_AT": str(WORKER_STARTED_AT)},
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
            text=True,
        )
        if done.returncode != 0:
            return {"error": done.stderr[-4000:] or f"Media worker exited with {done.returncode}"}
        with open(output_file) as f:
            return json.load(f)


# The SDK starts helper processes. Python 3.14 starts them with forkserver,
# which imports this file again, so the worker must only start from here.
if __name__ == "__main__":
    runpod.serverless.start({"handler": handler})
