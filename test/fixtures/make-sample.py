"""Regenerate the import fixture: python3 test/fixtures/make-sample.py"""
from openpyxl import Workbook
from pathlib import Path

wb = Workbook(); ws = wb.active; ws.title = "Products"
for r in [
    ["Name","Variant","SKU","Barcode","Category","Brand","Cost","Sell price","Opening stock","Alert below"],
    ["Gel Polish","Ruby Red 15ml","NL-001","6001234567890","Nails","ColorLux",45,129,10,3],
    ["Lash Glue & Remover","","NL-002","0601234567890","Lashes","Bond <X>",29.5,89.99,5,2],
    ["Crème Brûlée Mask","200ml","NL-003","","Skincare","Lumé",12.99,39.95,0,1],
]:
    ws.append(r)
for cell in ("D2","D3"):
    ws[cell].number_format = "@"
ws["D3"] = "0601234567890"
ws["F12"] = "stray cell far below"
wb.save(Path(__file__).with_name("sample.xlsx"))
print("sample.xlsx written")
