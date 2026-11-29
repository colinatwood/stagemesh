"""Versioned, fail-closed stage-template storage for the operator UI."""
from __future__ import annotations

from copy import deepcopy
import json
import math
from pathlib import Path
from threading import RLock
from time import time
from uuid import uuid4


def _validate_dimensions(value):
    if not isinstance(value, dict):
        raise ValueError("stage dimensions must be an object")
    dimensions = {}
    for axis, maximum in (("width", 120), ("depth", 80)):
        distance = value.get(axis)
        if type(distance) not in (int, float) or not 2 <= distance <= maximum:
            raise ValueError(f"stage {axis} must be in 2..{maximum} metres")
        dimensions[axis] = distance
    return dimensions


class StageTemplateConflict(RuntimeError):
    """A template changed since the caller last read it."""


class StageTemplateStoreCorrupt(RuntimeError):
    """The persisted template store cannot be trusted or safely replaced."""


class StageTemplateStore:
    def __init__(self, path: Path):
        self.path, self._lock = path, RLock()
        self._templates = self._load()

    def _load(self):
        temporary = self.path.with_suffix(".tmp")
        if temporary.exists():
            raise StageTemplateStoreCorrupt(
                "stage template store has an incomplete temporary write"
            )
        try:
            serialized = self.path.read_text(encoding="utf-8")
        except FileNotFoundError:
            return {}
        except (OSError, UnicodeDecodeError) as exc:
            raise StageTemplateStoreCorrupt(
                "stage template store is unreadable or malformed"
            ) from exc
        try:
            data = json.loads(serialized)
        except json.JSONDecodeError as exc:
            raise StageTemplateStoreCorrupt(
                "stage template store is unreadable or malformed"
            ) from exc
        self._validate_loaded(data)
        return data

    @staticmethod
    def _validate_loaded(data):
        if not isinstance(data, dict):
            raise StageTemplateStoreCorrupt(
                "stage template store is unreadable or malformed"
            )
        for template_id, document in data.items():
            if not isinstance(template_id, str) or not template_id:
                raise StageTemplateStoreCorrupt(
                    "stage template store is unreadable or malformed"
                )
            if not isinstance(document, dict):
                raise StageTemplateStoreCorrupt(
                    "stage template store is unreadable or malformed"
                )
            revision = document.get("revision")
            updated_at = document.get("updatedAt")
            objects = document.get("objects")
            if (
                document.get("version") != 1
                or not isinstance(document.get("name"), str)
                or not document["name"]
                or type(revision) is not int
                or revision < 1
                or document.get("state") not in {"draft", "published"}
                or isinstance(updated_at, bool)
                or not isinstance(updated_at, (int, float))
                or not math.isfinite(updated_at)
                or not isinstance(objects, list)
                or len(objects) > 5000
            ):
                raise StageTemplateStoreCorrupt(
                    "stage template store is unreadable or malformed"
                )
            if "dimensions" in document:
                try:
                    _validate_dimensions(document["dimensions"])
                except ValueError as exc:
                    raise StageTemplateStoreCorrupt("invalid saved stage dimensions") from exc
            object_ids = set()
            for item in objects:
                x = item.get("x") if isinstance(item, dict) else None
                y = item.get("y") if isinstance(item, dict) else None
                if (
                    not isinstance(item, dict)
                    or not isinstance(item.get("id"), str)
                    or not item["id"]
                    or item["id"] in object_ids
                    or not isinstance(item.get("type"), str)
                    or not item["type"]
                    or len(item["type"]) > 32
                    or not isinstance(item.get("label"), str)
                    or not item["label"].strip()
                    or len(item["label"]) > 128
                    or isinstance(x, bool)
                    or not isinstance(x, (int, float))
                    or not math.isfinite(x)
                    or not 0 <= x <= 100
                    or isinstance(y, bool)
                    or not isinstance(y, (int, float))
                    or not math.isfinite(y)
                    or not 0 <= y <= 100
                    or ("rotation" in item and (
                        isinstance(item["rotation"], bool)
                        or not isinstance(item["rotation"], (int, float))
                        or not math.isfinite(item["rotation"])
                        or not 0 <= item["rotation"] < 360
                    ))
                ):
                    raise StageTemplateStoreCorrupt(
                        "stage template store is unreadable or malformed"
                    )
                object_ids.add(item["id"])

    def _save(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_suffix(".tmp")
        tmp.write_text(json.dumps(self._templates, sort_keys=True, indent=2))
        tmp.replace(self.path)

    @staticmethod
    def validate(document):
        if not isinstance(document, dict): raise ValueError("template must be an object")
        if "version" in document and document["version"] != 1:
            raise ValueError("supported template version 1 required")
        name = document.get("name")
        if name is None or name == "":
            name = "Untitled stage template"
        elif not isinstance(name, str) or not name.strip() or len(name) > 128:
            raise ValueError("template name must contain 1..128 characters")
        objects = document.get("objects", [])
        if not isinstance(objects, list) or len(objects) > 5000: raise ValueError("objects must be a bounded array")
        normalized = []
        object_ids = set()
        for item in objects:
            if not isinstance(item, dict):
                raise ValueError("each object must be an object record")
            label = item.get("label")
            if not isinstance(label, str) or not label.strip() or len(label) > 128:
                raise ValueError("each object label must contain 1..128 characters")
            coordinates = []
            for axis in ("x", "y"):
                value = item.get(axis, 50)
                if (
                    isinstance(value, bool)
                    or not isinstance(value, (int, float))
                    or not math.isfinite(value)
                    or not 0 <= value <= 100
                ):
                    raise ValueError("object coordinates must be finite numbers in 0..100")
                coordinates.append(float(value))
            x, y = coordinates
            raw_id = item.get("id")
            if raw_id is None or raw_id == "":
                object_id = str(uuid4())
            elif not isinstance(raw_id, str):
                raise ValueError("object ID must be a string")
            else:
                object_id = raw_id
            if object_id in object_ids: raise ValueError("object IDs must be unique within a template")
            object_ids.add(object_id)
            object_type = item.get("type")
            if object_type is None or object_type == "":
                object_type = "marker"
            elif not isinstance(object_type, str) or len(object_type) > 32:
                raise ValueError("object type must contain 1..32 characters")
            record = {"id": object_id, "type": object_type, "label": label, "x": x, "y": y}
            if "rotation" in item:
                rotation = item["rotation"]
                if isinstance(rotation, bool) or not isinstance(rotation, (int, float)) or not math.isfinite(rotation) or not 0 <= rotation < 360:
                    raise ValueError("object orientation must be a finite number in 0..<360")
                record["rotation"] = float(rotation)
            normalized.append(record)
        result = {"version": 1, "name": name, "objects": normalized}
        if "dimensions" in document:
            result["dimensions"] = _validate_dimensions(document["dimensions"])
        return result

    def list(self):
        with self._lock: return [{"templateId": key, **deepcopy(value)} for key, value in self._templates.items()]

    def get(self, template_id):
        with self._lock:
            if template_id not in self._templates: raise KeyError(template_id)
            return {"templateId": template_id, **deepcopy(self._templates[template_id])}

    def create(self, document):
        normalized = self.validate(document); template_id = str(uuid4())
        with self._lock:
            self._templates[template_id] = {**normalized, "revision": 1, "state": "draft", "updatedAt": time()}
            try:
                self._save()
            except OSError:
                self._templates.pop(template_id, None)
                raise
            return self.get(template_id)

    def update(self, template_id, expected_revision, document):
        normalized = self.validate(document)
        with self._lock:
            current = self._templates.get(template_id)
            if current is None:
                raise KeyError(template_id)
            if expected_revision != current["revision"]:
                raise StageTemplateConflict(
                    f"template revision conflict: expected {expected_revision}, current {current['revision']}"
                )
            previous = deepcopy(current)
            self._templates[template_id] = {
                **normalized, "revision": current["revision"] + 1,
                "state": "draft", "updatedAt": time(),
            }
            try:
                self._save()
            except OSError:
                self._templates[template_id] = previous
                raise
            return self.get(template_id)

    def delete(self, template_id, expected_revision):
        with self._lock:
            current = self._templates.get(template_id)
            if current is None:
                raise KeyError(template_id)
            if expected_revision != current["revision"]:
                raise StageTemplateConflict(
                    f"template revision conflict: expected {expected_revision}, current {current['revision']}"
                )
            previous = self._templates.pop(template_id)
            try:
                self._save()
            except OSError:
                self._templates[template_id] = previous
                raise
            return {"deleted": True, "templateId": template_id, "physicalOutputsArmed": False}

    def validate_saved(self, template_id):
        item = self.get(template_id); self.validate(item)
        return {"valid": True, "templateId": template_id, "objectCount": len(item["objects"]), "physicalOutputsArmed": False}

    def publish(self, template_id):
        result = self.validate_saved(template_id)
        with self._lock:
            previous = deepcopy(self._templates[template_id])
            self._templates[template_id]["state"] = "published"
            self._templates[template_id]["revision"] += 1
            self._templates[template_id]["updatedAt"] = time()
            try:
                self._save()
            except OSError:
                self._templates[template_id] = previous
                raise
            return {**result, "state": "published", "revision": self._templates[template_id]["revision"], "physicalOutputsArmed": False}
