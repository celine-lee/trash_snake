from __future__ import annotations

import re
from io import BytesIO
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import requests

from .log import PhaseLogger

ICON_SIZE = 64
USER_AGENT = "TrashSnakeMapBuilder/0.1 (local map build)"
OSM_IMAGE_KEYS = ("image", "logo", "brand:logo", "image:logo")
WEBSITE_KEYS = ("website", "contact:website", "url")


def icon_slug(est: dict[str, Any]) -> str:
    raw = (est.get("brand") or est.get("name") or "store").strip()
    slug = re.sub(r"[^a-z0-9]+", "-", raw.lower()).strip("-")
    return (slug[:48] or "store")


def _website_from_tags(tags: dict[str, str]) -> str | None:
    for key in WEBSITE_KEYS:
        val = (tags.get(key) or "").strip()
        if not val:
            continue
        if "://" in val:
            return val
        return f"https://{val}"
    return None


def _osm_image_url(tags: dict[str, str]) -> str | None:
    for key in OSM_IMAGE_KEYS:
        val = (tags.get(key) or "").strip()
        if val.startswith("http://") or val.startswith("https://"):
            return val
    return None


def _domain_from_website(website: str) -> str | None:
    try:
        parsed = urlparse(website if "://" in website else f"https://{website}")
        host = parsed.netloc.lower().removeprefix("www.")
        return host or None
    except Exception:
        return None


def _favicon_fetch_url(website: str) -> str | None:
    host = _domain_from_website(website)
    if not host:
        return None
    return f"https://www.google.com/s2/favicons?domain={host}&sz=128"


def _save_image_bytes(data: bytes, dest: Path) -> bool:
    try:
        from PIL import Image

        img = Image.open(BytesIO(data))
        img = img.convert("RGBA")
        img.thumbnail((ICON_SIZE, ICON_SIZE), Image.Resampling.LANCZOS)
        dest.parent.mkdir(parents=True, exist_ok=True)
        img.save(dest, format="PNG", optimize=True)
        return True
    except Exception:
        return False


def _download_to_icon(url: str, dest: Path, log: PhaseLogger, label: str) -> bool:
    if dest.exists():
        return True
    try:
        resp = requests.get(
            url,
            headers={"User-Agent": USER_AGENT},
            timeout=20,
            allow_redirects=True,
        )
        if resp.status_code != 200 or not resp.content:
            return False
        if not _save_image_bytes(resp.content, dest):
            return False
        log.info(f"    icon [{label}] {dest.name}")
        return True
    except Exception as exc:
        log.info(f"    icon skip ({label}): {exc}")
        return False


def _icon_rel_path(slug: str) -> str:
    return f"icons/{slug}.png"


def resolve_icon_for_establishment(
    est: dict[str, Any],
    icons_dir: Path,
    log: PhaseLogger,
) -> str | None:
    """
    Priority: cached file → OSM image URL → website favicon → None (emoji fallback).
    Sets est['icon'] to game-relative path when successful. Returns source label.
    """
    slug = icon_slug(est)
    dest = icons_dir / f"{slug}.png"
    rel = _icon_rel_path(slug)

    if dest.exists():
        est["icon"] = rel
        return "cached"

    tags: dict[str, str] = est.get("osmTags") or {}

    osm_url = est.get("osmImage") or _osm_image_url(tags)
    if osm_url and _download_to_icon(osm_url, dest, log, "osm"):
        est["icon"] = rel
        return "osm"

    website = est.get("website") or _website_from_tags(tags)
    if website:
        fav_url = _favicon_fetch_url(website)
        if fav_url and _download_to_icon(fav_url, dest, log, "favicon"):
            est["icon"] = rel
            return "favicon"

    est.pop("icon", None)
    return None


def attach_store_icons(
    establishments: list[dict[str, Any]],
    icons_dir: Path,
    log: PhaseLogger,
) -> None:
    """Resolve PNG icons for all establishments (mutates list in place)."""
    icons_dir.mkdir(parents=True, exist_ok=True)
    log.info(f"Store icons → {icons_dir}")

    stats = {"cached": 0, "osm": 0, "favicon": 0, "emoji": 0}
    counted_slugs: set[str] = set()

    for est in establishments:
        slug = icon_slug(est)
        source = resolve_icon_for_establishment(est, icons_dir, log)

        if slug not in counted_slugs:
            counted_slugs.add(slug)
            if source == "cached":
                stats["cached"] += 1
            elif source == "osm":
                stats["osm"] += 1
            elif source == "favicon":
                stats["favicon"] += 1
            else:
                stats["emoji"] += 1

        est.pop("osmTags", None)

    log.info(
        "  icons: "
        f"{stats['cached']} cached, "
        f"{stats['osm']} from OSM image, "
        f"{stats['favicon']} from favicon, "
        f"{stats['emoji']} emoji-only"
    )
