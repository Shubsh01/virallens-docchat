"""Generates the sample PDFs in fixtures/ used for manual and automated tests.
Fictional company and numbers. Run: python scripts/make_fixtures.py"""
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, PageBreak

styles = getSampleStyleSheet()

def leave_policy(path, version, annual_days, sick_days, carry):
    doc = SimpleDocTemplate(path, pagesize=A4)
    s = [
        Paragraph(f"Northwind Traders Leave Policy (v{version})", styles["Title"]),
        Paragraph("1. Purpose", styles["Heading2"]),
        Paragraph("This policy explains how employees of Northwind Traders accrue and use paid leave. "
                  "It applies to all full-time employees in India. Part-time employees accrue leave pro rata "
                  "based on contracted hours.", styles["BodyText"]),
        Paragraph("2. Leave entitlements", styles["Heading2"]),
        Paragraph("Table 1: Annual leave entitlement by leave type", styles["BodyText"]),
        Table([
            ["Leave type", "Days per year", "Paid", "Notice required"],
            ["Annual leave", str(annual_days), "Yes", "14 days"],
            ["Sick leave", str(sick_days), "Yes", "Same day"],
            ["Parental leave", "182", "Yes", "8 weeks"],
            ["Bereavement leave", "5", "Yes", "None"],
            ["Unpaid leave", "Up to 30", "No", "30 days"],
        ]),
        Spacer(1, 12),
        Paragraph("3. Carry forward", styles["Heading2"]),
        Paragraph(f"Employees may carry forward up to {carry} unused annual leave days into the next calendar year. "
                  "Any days above this limit lapse on 31 March. Sick leave cannot be carried forward.", styles["BodyText"]),
        PageBreak(),
        Paragraph("4. Approval process", styles["Heading2"]),
        Paragraph("Leave requests are submitted in the HR portal and approved by the reporting manager. "
                  "Requests longer than ten working days also need approval from the department head.", styles["BodyText"]),
        Paragraph("Table 2: Approval matrix", styles["BodyText"]),
        Table([
            ["Request length", "Approver", "Response time"],
            ["1 to 3 days", "Reporting manager", "2 working days"],
            ["4 to 10 days", "Reporting manager", "5 working days"],
            ["More than 10 days", "Department head", "10 working days"],
        ]),
    ]
    doc.build(s)

def pricing(path):
    doc = SimpleDocTemplate(path, pagesize=A4)
    rows = [["SKU", "Product", "Region", "Unit price (INR)", "Min order"]]
    products = ["Green tea", "Black tea", "Oolong", "Chai masala", "Darjeeling first flush", "Assam CTC"]
    regions = ["North", "South", "East", "West"]
    i = 0
    for p in products:
        for r in regions:
            i += 1
            rows.append([f"NW-{1000+i}", p, r, f"{180 + i * 7}", f"{10 * (1 + i % 4)} kg"])
    s = [Paragraph("Northwind Wholesale Price List 2026", styles["Title"]),
         Paragraph("Prices exclude GST. Orders below the minimum order quantity are charged a 5 percent handling fee.", styles["BodyText"]),
         Spacer(1, 8), Table(rows, repeatRows=1)]
    doc.build(s)

leave_policy("fixtures/Leave_Policy.pdf", 1, 18, 10, 5)
leave_policy("fixtures/v2/Leave_Policy.pdf", 2, 21, 12, 8)
pricing("fixtures/Price_List.pdf")
print("ok")
