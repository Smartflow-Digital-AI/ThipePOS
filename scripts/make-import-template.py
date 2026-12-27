"""Builds public/product-import-template.xlsx.

Run after changing TEMPLATE_HEADERS in lib/import/products.ts:
    python3 scripts/make-import-template.py
"""
from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter
from pathlib import Path

HEADERS = ["Name", "Variant", "SKU", "Barcode", "Category", "Brand",
           "Cost", "Sell price", "Opening stock", "Alert below"]
WIDTHS  = [30, 20, 14, 18, 16, 18, 10, 12, 14, 12]

wb = Workbook()
ws = wb.active
ws.title = "Products"

ws.append(HEADERS)
head = Font(bold=True, color="FFFFFF")
fill = PatternFill("solid", fgColor="2F6B4F")
for i, _ in enumerate(HEADERS, start=1):
    c = ws.cell(row=1, column=i)
    c.font, c.fill = head, fill
    c.alignment = Alignment(vertical="center")
    ws.column_dimensions[get_column_letter(i)].width = WIDTHS[i - 1]
ws.row_dimensions[1].height = 22
ws.freeze_panes = "A2"

# Two examples, to be typed over. Marked so nobody imports them by accident.
ws.append(["EXAMPLE — delete this row", "Ruby Red 15ml", "NL-CL-GP03",
           "6001234567890", "Nails", "ColorLux", 45, 129, 12, 3])
ws.append(["EXAMPLE — delete this row", "200ml", "SK-LU-HM01",
           "", "Skincare", "Lumé", 62.5, 159.95, 6, 2])
for r in (2, 3):
    ws.cell(row=r, column=1).font = Font(italic=True, color="9A9A9A")

# Barcodes are TEXT. As numbers Excel drops the leading zero off
# 0601234567890 and turns long ones into 6.00123E+12 — either way the
# product will not scan.
for r in range(2, 500):
    ws.cell(row=r, column=4).number_format = "@"

notes = wb.create_sheet("How to fill this in")
notes.column_dimensions["A"].width = 100
for line in [
    "FILLING IN THE PRODUCT IMPORT",
    "",
    "Type over the two EXAMPLE rows and delete anything left of them.",
    "One product per row. Leave a cell blank if you do not have it.",
    "",
    "Name            Required. What the product is: Gel Polish",
    "Variant         The version: Ruby Red 15ml. Leave blank if there is only one.",
    "SKU             Your own code, if you use one. Must not repeat.",
    "Barcode         Scan it in with the gun. Must not repeat.",
    "Category        Hair, Nails, Cosmetics, Skincare, Tools — or your own, it will be created.",
    "Brand           Created if it is new.",
    "Cost            What you pay, per unit. 45 or 45.00 or 45,00 all work.",
    "Sell price      Required. What the customer pays. Must not be below Cost.",
    "Opening stock   How many you have right now. Blank or 0 is fine.",
    "Alert below     Warn me when stock drops under this.",
    "",
    "BARCODES",
    "The Barcode column is formatted as Text on purpose. Do not change it to",
    "Number: Excel drops the leading zero off 0601234567890 and turns long",
    "barcodes into 6.00123E+12, and the product will not scan at the till.",
    "",
    "BEFORE YOU UPLOAD",
    "Nothing is saved until you have looked at the preview and pressed Import.",
    "Any row with a problem is listed with its row number, and no part of the",
    "file is imported until every problem is fixed.",
]:
    notes.append([line])
notes["A1"].font = Font(bold=True, size=13)

out = Path("public/product-import-template.xlsx")
out.parent.mkdir(exist_ok=True)
wb.save(out)
print(f"{out} written")
