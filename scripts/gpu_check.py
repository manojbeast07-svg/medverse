import platform
import subprocess

import torch

print("=== MEDVERSE XR GPU DIAGNOSTICS ===")
print("Operating system:", platform.platform())
print("Python:", platform.python_version())

try:
    result = subprocess.run(
        ["nvidia-smi"],
        capture_output=True,
        text=True,
        check=True,
    )
    print("\n=== NVIDIA SMI ===")
    print(result.stdout)
except Exception as exc:
    print("NVIDIA GPU information unavailable:", exc)

print("\n=== PYTORCH ===")
print("PyTorch:", torch.__version__)
print("CUDA runtime:", torch.version.cuda)
print("CUDA available:", torch.cuda.is_available())
print("GPU count:", torch.cuda.device_count())

for index in range(torch.cuda.device_count()):
    props = torch.cuda.get_device_properties(index)
    print(f"\nGPU {index}")
    print("Name:", props.name)
    print("VRAM:", round(props.total_memory / 1024**3, 2), "GB")
    print("Compute capability:", props.major, props.minor)

    if torch.cuda.is_available():
        x = torch.randn((1024, 1024), device=f"cuda:{index}")
        y = x @ x
        torch.cuda.synchronize()
        print("CUDA matrix test: PASS")
        del x, y

print("\n=== DIAGNOSTICS COMPLETE ===")
