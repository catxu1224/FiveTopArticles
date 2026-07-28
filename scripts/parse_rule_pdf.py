from __future__ import annotations

import json
import re
import sys
import time
from pathlib import Path
from typing import Any

import pdfplumber
from pypdf import PdfReader


SPACE_RE = re.compile(r"[ \t\u3000]+")
LINE_SPACE_RE = re.compile(r"\s*\n\s*")
CATEGORY_RE = re.compile(r"^\s*(\d+(?:\.\d+){0,4})\s*[.、]?\s*(.*)$")
INDUSTRY_CODE_RE = re.compile(r"(?<!\d)(\d{4})(?!\d)")
STANDARD_RE = re.compile(
    r"(?:GB(?:/T)?|HJ|JB(?:/T)?|NB(?:/T)?|DL(?:/T)?|TSG|CJ(?:/T)?|JT(?:/T)?|YD(?:/T)?|NY(?:/T)?)"
    r"\s*[A-Z]?\s*\d+(?:\.\d+)*(?:-\d{4})?",
    re.IGNORECASE,
)


def clean_cell(value: Any, limit: int = 20000) -> str:
    if value is None:
        return ""
    text = str(value).replace("\x00", "")
    text = LINE_SPACE_RE.sub("\n", text)
    text = "\n".join(SPACE_RE.sub(" ", line).strip() for line in text.splitlines())
    return "\n".join(line for line in text.splitlines() if line).strip()[:limit]


def normalize_header(value: str) -> str:
    return re.sub(r"[\s/（）()、·]", "", value)


def compact_cell(value: str) -> str:
    return re.sub(r"\s+", "", value)


def is_header_row(cells: list[str]) -> bool:
    joined = normalize_header("".join(cells))
    signals = ["领域", "国民经济行业代码", "行业类别名称", "条件标准", "备注"]
    return sum(signal in joined for signal in signals) >= 2


def category_parts(value: str) -> tuple[str, str] | tuple[None, None]:
    first_line = value.splitlines()[0] if value else ""
    match = CATEGORY_RE.match(first_line)
    if not match:
        return None, None
    code = match.group(1)
    name = match.group(2).strip(" .、")
    if not name and len(value.splitlines()) > 1:
        name = value.splitlines()[1].strip()
    return code, name


def update_category_path(paths: dict[int, str], code: str, name: str) -> list[str]:
    level = code.count(".") + 1
    paths[level] = f"{code} {name}".strip()
    for stale_level in list(paths):
        if stale_level > level:
            paths.pop(stale_level, None)
    return [paths[index] for index in sorted(paths)]


def pad_columns(cells: list[str]) -> list[str]:
    if len(cells) >= 6:
        if len(cells) == 6:
            return cells
        return cells[:5] + ["\n".join(cells[5:])]
    return cells + [""] * (6 - len(cells))


def table_rule(
    cells: list[str],
    page_number: int,
    table_number: int,
    row_number: int,
    category_paths: dict[int, str],
    current_category: dict[str, Any],
    occurrence: dict[str, int],
) -> dict[str, Any] | None:
    domain, industry_code, industry_name, condition, remarks, ghg = pad_columns(cells)
    compact_domain = compact_cell(domain)
    compact_industry_code = compact_cell(industry_code)
    compact_industry_name = compact_cell(industry_name)
    compact_ghg = compact_cell(ghg)
    code, name = category_parts(compact_domain)
    if code:
        current_category["code"] = code
        current_category["name"] = name or current_category.get("name", "")
        current_category["path"] = update_category_path(
            category_paths, code, current_category["name"]
        )

    code = code or current_category.get("code", "")
    name = name or current_category.get("name", "")
    category_path = current_category.get("path", [])
    industry_codes = INDUSTRY_CODE_RE.findall(compact_industry_code)

    substantive = bool(condition or industry_codes or compact_industry_name)
    if not substantive:
        return None
    if not code and not condition:
        return None

    occurrence[code or "UNCLASSIFIED"] = occurrence.get(code or "UNCLASSIFIED", 0) + 1
    sequence = occurrence[code or "UNCLASSIFIED"]
    rule_key = f"{code or 'UNCLASSIFIED'}#{sequence}"
    standards = sorted(set(STANDARD_RE.findall(f"{condition}\n{remarks}")))

    confidence = 0.55
    if code:
        confidence += 0.12
    if condition:
        confidence += 0.18
    if industry_codes:
        confidence += 0.08
    if industry_name:
        confidence += 0.04
    confidence = min(confidence, 0.97)

    source_text = " | ".join(
        part for part in [domain, industry_code, industry_name, condition, remarks, ghg] if part
    )
    return {
        "rule_key": rule_key,
        "rule_code": code or "待人工编号",
        "rule_name": name or compact_industry_name or "待人工确认",
        "category_path": category_path,
        "industry_codes": industry_codes,
        "industry_names": [compact_industry_name] if compact_industry_name else [],
        "applicable_conditions": condition,
        "remarks": remarks,
        "greenhouse_gas_reduction_contribution": "√" in compact_ghg or "是" in compact_ghg,
        "referenced_standards": standards,
        "required_materials": [],
        "exclusions": "",
        "source": {
            "page": page_number,
            "table": table_number,
            "row": row_number,
            "original_text": source_text[:5000],
        },
        "confidence": round(confidence, 2),
        "review_status": "待人工复核",
    }


def fallback_sections(pages: list[dict[str, Any]]) -> list[dict[str, Any]]:
    sections: list[dict[str, Any]] = []
    for page in pages:
        for line_index, line in enumerate(page["text"].splitlines(), start=1):
            code, name = category_parts(line)
            if not code or code.count(".") < 1 or not name:
                continue
            sections.append(
                {
                    "rule_key": f"{code}#TEXT-{page['page']}-{line_index}",
                    "rule_code": code,
                    "rule_name": name,
                    "category_path": [f"{code} {name}"],
                    "industry_codes": [],
                    "industry_names": [],
                    "applicable_conditions": "",
                    "remarks": "",
                    "greenhouse_gas_reduction_contribution": False,
                    "referenced_standards": [],
                    "required_materials": [],
                    "exclusions": "",
                    "source": {
                        "page": page["page"],
                        "table": None,
                        "row": None,
                        "original_text": line[:1000],
                    },
                    "confidence": 0.45,
                    "review_status": "待人工复核",
                }
            )
    return sections


def write_progress(
    progress_path: Path | None,
    *,
    status: str,
    processed_pages: int,
    total_pages: int,
    tables: int,
    rules: int,
    message: str,
) -> None:
    if progress_path is None:
        return
    percent = round(processed_pages / total_pages * 100, 1) if total_pages else 0
    payload = {
        "status": status,
        "processed_pages": processed_pages,
        "total_pages": total_pages,
        "percent": percent,
        "tables_detected": tables,
        "draft_rules_detected": rules,
        "message": message,
        "updated_at": time.time(),
    }
    progress_path.parent.mkdir(parents=True, exist_ok=True)
    temporary_path = progress_path.with_suffix(
        progress_path.suffix + f".{int(time.time() * 1000)}.tmp"
    )
    temporary_path.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    for attempt in range(30):
        try:
            temporary_path.replace(progress_path)
            break
        except PermissionError:
            if attempt == 29:
                raise
            time.sleep(0.02)


def main() -> int:
    if len(sys.argv) not in (3, 4):
        print(
            "usage: parse_rule_pdf.py INPUT.pdf OUTPUT.json [PROGRESS.json]",
            file=sys.stderr,
        )
        return 2

    input_path = Path(sys.argv[1])
    output_path = Path(sys.argv[2])
    progress_path = Path(sys.argv[3]) if len(sys.argv) == 4 else None
    if not input_path.exists():
        print("input PDF not found", file=sys.stderr)
        return 2

    reader = PdfReader(str(input_path))
    page_count = len(reader.pages)
    write_progress(
        progress_path,
        status="processing",
        processed_pages=0,
        total_pages=page_count,
        tables=0,
        rules=0,
        message="正在初始化 PDF 文本与表格解析",
    )
    pages: list[dict[str, Any]] = []
    draft_rules: list[dict[str, Any]] = []
    category_paths: dict[int, str] = {}
    current_category: dict[str, Any] = {}
    occurrence: dict[str, int] = {}
    table_count = 0
    table_row_count = 0
    scanned_pages: list[int] = []
    failed_pages: list[dict[str, Any]] = []

    with pdfplumber.open(str(input_path)) as pdf:
        for page_number, page in enumerate(pdf.pages, start=1):
            try:
                text = clean_cell(
                    page.extract_text(x_tolerance=2, y_tolerance=3, layout=False) or "",
                    100000,
                )
                if len(text) < 20:
                    scanned_pages.append(page_number)

                page_tables = page.extract_tables(
                    {
                        "vertical_strategy": "lines",
                        "horizontal_strategy": "lines",
                        "intersection_tolerance": 5,
                        "snap_tolerance": 4,
                        "join_tolerance": 4,
                        "text_tolerance": 3,
                    }
                )
                page_table_rows = 0
                for local_table_number, table in enumerate(page_tables, start=1):
                    cleaned_rows = [
                        [clean_cell(cell) for cell in row]
                        for row in table
                        if row and any(clean_cell(cell) for cell in row)
                    ]
                    if not cleaned_rows:
                        continue
                    table_count += 1
                    for local_row_number, cells in enumerate(cleaned_rows, start=1):
                        if is_header_row(cells):
                            continue
                        table_row_count += 1
                        page_table_rows += 1
                        rule = table_rule(
                            cells,
                            page_number,
                            local_table_number,
                            local_row_number,
                            category_paths,
                            current_category,
                            occurrence,
                        )
                        if rule:
                            draft_rules.append(rule)

                pages.append(
                    {
                        "page": page_number,
                        "text": text,
                        "character_count": len(text),
                        "table_count": len(page_tables),
                        "table_row_count": page_table_rows,
                        "needs_ocr": page_number in scanned_pages,
                    }
                )
            except Exception as error:  # noqa: BLE001
                failed_pages.append({"page": page_number, "error": str(error)[:500]})
                pages.append(
                    {
                        "page": page_number,
                        "text": "",
                        "character_count": 0,
                        "table_count": 0,
                        "table_row_count": 0,
                        "needs_ocr": True,
                    }
                )
            write_progress(
                progress_path,
                status="processing",
                processed_pages=page_number,
                total_pages=page_count,
                tables=table_count,
                rules=len(draft_rules),
                message=f"正在解析第 {page_number} / {page_count} 页",
            )

    if not draft_rules:
        draft_rules = fallback_sections(pages)

    low_confidence = sum(rule["confidence"] < 0.7 for rule in draft_rules)
    unique_categories = len({rule["rule_code"] for rule in draft_rules})
    industry_mappings = sum(len(rule["industry_codes"]) for rule in draft_rules)
    all_text = "\n".join(page["text"] for page in pages[:8])
    detected_version = "2025年版" if "2025年版" in all_text else "解析草稿"
    document_type = (
        "绿色金融支持项目目录"
        if "绿色金融支持项目目录" in all_text
        else "监管规则目录"
    )

    result = {
        "parser": {
            "name": "GreenLens PDF Table Parser",
            "version": "1.0.0",
            "text_engine": "pdfplumber",
            "metadata_engine": "pypdf",
            "ocr_engine": None,
        },
        "document_type": document_type,
        "detected_version": detected_version,
        "summary": {
            "page_count": page_count,
            "parsed_page_count": page_count - len(failed_pages),
            "character_count": sum(page["character_count"] for page in pages),
            "table_count": table_count,
            "table_row_count": table_row_count,
            "draft_rule_count": len(draft_rules),
            "unique_category_count": unique_categories,
            "industry_mapping_count": industry_mappings,
            "low_confidence_rule_count": low_confidence,
            "ocr_required_page_count": len(scanned_pages),
            "ocr_required_pages": scanned_pages,
            "failed_page_count": len(failed_pages),
            "failed_pages": failed_pages,
        },
        "pages": pages,
        "draft_rules": draft_rules,
    }
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    write_progress(
        progress_path,
        status="completed",
        processed_pages=page_count,
        total_pages=page_count,
        tables=table_count,
        rules=len(draft_rules),
        message="PDF 文本与表格解析完成",
    )
    print(
        json.dumps(
            {
                "status": "ok",
                "pages": page_count,
                "draft_rules": len(draft_rules),
            },
            ensure_ascii=False,
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
