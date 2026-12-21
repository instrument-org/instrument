import sys
from openpyxl import Workbook
from openpyxl.chart import BarChart, Reference
from openpyxl.formatting.rule import ColorScaleRule, CellIsRule, FormulaRule
from openpyxl.worksheet.datavalidation import DataValidation
from openpyxl.worksheet.table import Table
from openpyxl.styles import Font, PatternFill
wb=Workbook(); ws=wb.active; ws.title="Budget"
ws.append(["Item","Q1","Q2","Total"])
for i in range(2,12): ws.append([f"Line {i}", i*10, i*12, f"=B{i}+C{i}"])
ws["A1"].font=Font(bold=True); ws["A1"].fill=PatternFill("solid",fgColor="DDEEFF")
ws.freeze_panes="A2"; ws.column_dimensions["A"].width=20
ws.add_table(Table(displayName="Budget",ref="A1:D11"))
ws.conditional_formatting.add("D2:D11",ColorScaleRule(start_type="min",start_color="FFFFFF",end_type="max",end_color="63BE7B"))
ws.conditional_formatting.add("B2:B11",CellIsRule(operator="greaterThan",formula=["50"],font=Font(color="9C0006")))
dv=DataValidation(type="list",formula1='"Yes,No"'); ws.add_data_validation(dv); dv.add("E2:E11")
c=BarChart(); c.add_data(Reference(ws,min_col=2,min_row=1,max_row=11),titles_from_data=True); ws.add_chart(c,"G2")
wb.defined_names["Totals"]=__import__("openpyxl").workbook.defined_name.DefinedName("Totals",attr_text="Budget!$D$2:$D$11")
s2=wb.create_sheet("Notes"); s2["A1"]="hi"; s2.merge_cells("A1:C1")
wb.save(sys.argv[1])
