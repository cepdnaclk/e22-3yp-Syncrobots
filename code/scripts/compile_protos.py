"""Compile Protobuf definitions in backend/common/proto/ into backend/common/proto_gen/."""

from __future__ import annotations

import sys
from pathlib import Path

from grpc_tools import protoc

CODE_DIR = Path(__file__).resolve().parent.parent
PROTO_DIR = CODE_DIR / "backend" / "common" / "proto"
OUT_DIR = CODE_DIR / "backend" / "common" / "proto_gen"


def compile_protos() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    init_file = OUT_DIR / "__init__.py"
    if not init_file.exists():
        init_file.write_text('"""Generated Protobuf bindings for Swarm CPS."""\n', encoding="utf-8")

    proto_files = sorted(PROTO_DIR.glob("*.proto"))
    if not proto_files:
        raise FileNotFoundError(f"No .proto files found in {PROTO_DIR}")

    args = [
        "grpc_tools.protoc",
        f"-I{PROTO_DIR}",
        f"--python_out={OUT_DIR}",
        *[str(p) for p in proto_files],
    ]
    rc = protoc.main(args)
    if rc != 0:
        sys.exit(rc)

    print(f"[PROTO] Compiled {[p.name for p in proto_files]} -> {OUT_DIR}")


if __name__ == "__main__":
    compile_protos()
