"""Merge legacy Chotu, EMI Manager, and Electricals catalogue data into one JSON bundle.

The output is intentionally reviewable before import. It preserves source IDs and
adds migration metadata; it does not delete or modify any legacy database.
"""
from __future__ import annotations

import argparse
import csv
import json
import sqlite3
import uuid
from datetime import datetime, timezone
from pathlib import Path


def uid() -> str:
    return str(uuid.uuid4())


def now() -> str:
    return datetime.now(timezone.utc).isoformat()


def read_chotu(path: Path, output: dict) -> None:
    if not path.exists():
        return
    connection = sqlite3.connect(path)
    connection.row_factory = sqlite3.Row
    try:
        for table, collection in (("customer", "customers"), ("product", "products"), ("invoice", "invoices"), ("payment", "payments")):
            try:
                rows = connection.execute(f"SELECT * FROM {table}").fetchall()
            except sqlite3.Error:
                continue
            for row in rows:
                record = dict(row)
                source_id = str(record.get("id") or uid())
                record["id"] = record.get("id") or source_id
                record["_migration"] = {"source": "chotu", "source_id": source_id}
                output[collection][f"chotu-{source_id}"] = record

        try:
            rows = connection.execute("SELECT * FROM invoice_item").fetchall()
            for row in rows:
                record = dict(row)
                source_id = str(record.get("id") or uid())
                record["_migration"] = {"source": "chotu", "source_id": source_id}
                output["invoice_items"][f"chotu-{source_id}"] = record
        except sqlite3.Error:
            pass
    finally:
        connection.close()


def read_emi(path: Path, output: dict) -> None:
    if not path.exists():
        return
    raw = json.loads(path.read_text(encoding="utf-8"))
    for collection, documents in raw.items():
        if not isinstance(documents, dict):
            continue
        destination = output.setdefault(collection, {})
        for source_id, record in documents.items():
            record = dict(record)
            record["_migration"] = {"source": "emi-tool", "source_id": source_id}
            destination[f"emi-{source_id}"] = record


def read_catalogue(path: Path, output: dict) -> None:
    if not path.exists():
        return
    with path.open(newline="", encoding="utf-8-sig") as handle:
        for row in csv.DictReader(handle):
            name = (row.get("Item Name") or "").strip()
            if not name:
                continue
            source_id = (row.get("Item Code") or name).strip()
            output["products"][f"electricals-{source_id}"] = {
                "id": uid(),
                "name": name,
                "sku": source_id,
                "category": (row.get("Item Group") or "").strip(),
                "company": (row.get("Brand") or "").strip(),
                "unit": (row.get("Default Unit of Measure") or "Nos").strip(),
                "gst_rate": float(row.get("GST Rate (%)") or 0),
                "cost_price": float(row.get("Valuation Rate") or 0),
                "price": float(row.get("Standard Selling Rate") or 0),
                "stock": float(row.get("Opening Stock") or 0),
                "_migration": {"source": "electricals", "source_id": source_id},
            }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--chotu-db", type=Path)
    parser.add_argument("--emi-json", type=Path)
    parser.add_argument("--electricals-csv", type=Path)
    parser.add_argument("--output", type=Path, default=Path("migration-bundle.json"))
    args = parser.parse_args()

    bundle = {
        "version": 1,
        "created_at": now(),
        "collections": {name: {} for name in ("customers", "products", "invoices", "invoice_items", "payments", "emis", "reminders")},
        "notes": [
            "Review duplicate customers and products before importing.",
            "Electricals Billing has no historical invoices or customers to migrate.",
            "Generated PDFs remain archival files and are not converted into editable records.",
        ],
    }
    if args.chotu_db:
        read_chotu(args.chotu_db, bundle["collections"])
    if args.emi_json:
        read_emi(args.emi_json, bundle["collections"])
    if args.electricals_csv:
        read_catalogue(args.electricals_csv, bundle["collections"])

    args.output.write_text(json.dumps(bundle, indent=2, ensure_ascii=False), encoding="utf-8")
    counts = {name: len(records) for name, records in bundle["collections"].items()}
    print(json.dumps({"output": str(args.output), "counts": counts}, indent=2))


if __name__ == "__main__":
    main()
