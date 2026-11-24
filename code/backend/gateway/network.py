"""Dynamic LAN IP detection and broadcast address utilities."""

from __future__ import annotations

import ipaddress
import socket


def detect_local_ip() -> str:
    """Detect the active local LAN IPv4 address without sending network traffic."""
    candidates = [("8.8.8.8", 80), ("10.255.255.255", 1)]
    for target_ip, target_port in candidates:
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            sock.connect((target_ip, target_port))
            ip = sock.getsockname()[0]
            if ip and not ip.startswith("127."):
                return ip
        except OSError:
            continue
        finally:
            sock.close()

    try:
        hostname_ip = socket.gethostbyname(socket.gethostname())
        if hostname_ip and not hostname_ip.startswith("127."):
            return hostname_ip
    except OSError:
        pass

    return "127.0.0.1"


def get_broadcast_targets(local_ip: str) -> list[str]:
    """Return global broadcast plus the local /24 subnet broadcast address."""
    targets = ["255.255.255.255"]
    try:
        ip_obj = ipaddress.IPv4Address(local_ip)
        if not ip_obj.is_loopback:
            subnet_bcast = str(ipaddress.IPv4Network(f"{local_ip}/24", strict=False).broadcast_address)
            if subnet_bcast not in targets:
                targets.append(subnet_bcast)
        else:
            targets.append("127.0.0.1")
    except ValueError:
        pass
    return targets
