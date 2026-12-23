# What we need from Thipe before going live

The system is working. Everything below is information only she can give,
and most of it blocks trading rather than being nice to have.

Grouped by urgency. **Section 2 is now the only real blocker.**

> **Update:** the owner can now enter sections 1, 3 and 4 herself, on the
> Settings screen — shop details, VAT number, staff, PINs and back-office
> logins. We no longer need to be told these; we need her to type them.
> Walk her through it once and it is hers.

---

## 1. Legal — without this the receipts are not valid

South African law requires specific details on a tax invoice. Until these
are filled in, every slip prints **"SALES RECEIPT — not a tax invoice"**.
That is deliberate: printing an invoice without a valid VAT number is
worse than printing an honest receipt.

- [ ] **Is the business VAT registered?**
      - If **yes** → the **VAT number** (10 digits, starts with 4)
      - If **no** → say so, and we configure it correctly as a non-VAT shop.
        Nothing breaks; the slips just stop mentioning VAT.
- [ ] **Registered business name**, exactly as it should appear on an
      invoice (e.g. "Thipe Blinggirl (Pty) Ltd", not the shop sign)
- [ ] **Company registration number**, if registered
- [ ] **Trading address** — the physical shop
- [ ] **Shop phone number**
- [ ] **Shop email address** (for emailed receipts)

## 2. Products — the biggest job, and hers to do

Best as one spreadsheet. One row per product:

| Column | Notes |
|---|---|
| Product name | |
| Size / variant | e.g. 250ml, 22 inch |
| Category | Hair, Nails, Skin… |
| Brand | |
| **Barcode** | the number under the lines on the packaging |
| **Cost price** | what she pays the supplier |
| **Selling price** | what the customer pays |
| Current stock | units on the shelf today |
| Reorder level | when to warn her it is running low |

Two things worth saying to her plainly:

- **Cost price is the one everyone skips.** Without it there is no profit
  figure anywhere in the system, and the till **blocks any sale below
  cost** — so a missing or wrong cost stops real sales at the counter.
- **Products with no barcode** need labels printed, or they can only be
  found by searching the name. Tell us which ones so we can plan.

She can also type products in herself on the Products screen at any time —
nothing here needs a developer.

## 3. Staff and access

- [ ] **Full names and roles** for everyone who will use the system:
      *admin* (adds products, sees everything), *manager* (reports,
      approvals), *cashier* (till only), *stock controller* (deliveries,
      stock counts)
- [ ] **Email addresses** for admin / manager / stock controller — they
      sign in on a laptop. Cashiers do **not** need email; they use a
      4-digit PIN at the till.
- [ ] Would she prefer staff to sign in with an **employee number**
      instead of an email? Possible, about half a day's work, decide now
      rather than later.
- [ ] **Who should receive low-stock alerts?**

> All current passwords and PINs are setup values we generated. They must
> all be changed before trading, the admin PIN included. The current
> values are in `CREDENTIALS.local.md`, which is gitignored; this file is
> not.

## 4. Shop policy

These are already set to sensible defaults. She just needs to confirm or
change them.

- [ ] **Returns: 7 days, unopened products only.** Confirm?
- [ ] **Loyalty: 100 points = R50 voucher.** Confirm the value, and tell us
      how many points a customer earns per R1 spent.
- [ ] **Opening cash float per till** — how much cash starts in each drawer
- [ ] Trading hours

> Store-credit vouchers are valid for **3 years** — that is the Consumer
> Protection Act, not a setting.

## 5. Card payments

- [ ] Which **card machine**? Yoco is supported — we need to know which
      product (Neo, Khumo, or their online payments).
- [ ] If she is already with another provider, tell us who.

Card is the last device still simulated. Cash, vouchers and refunds all
work today.

## 6. The web address

The system currently lives at a temporary address. Two options:

**Option A — we host it on our domain** *(recommended)*
Something like `thipe.smartflowdigital.ai`. Free, works immediately,
nothing for her to buy or renew.

**Option B — her own domain**
e.g. `thipeblinggirl.co.za`. Looks better on a receipt, and she owns it.
We need to know:

- [ ] Does she **already own a domain** for the business?
- [ ] If yes — **who manages it**, and is there **email on it**? (We must
      not break her email when pointing the website.)
- [ ] If no — does she want us to register one, and who pays?
- [ ] What exactly should it be?

> A `.co.za` domain costs roughly R100–150 a year.

## 7. Hardware — just confirming

- [ ] How many tills are going live? (We have planned for 3.)
- [ ] Are there **3 cash drawers and 3 barcode scanners**, or only the
      3 printers?
- [ ] Are all three printers the same model?

---

## The short version, for a WhatsApp

> Hi — the POS is working end to end: scanning, receipts, cash drawer,
> refunds, reports. To finish setting it up for you I need:
>
> 1. VAT number (or confirmation that you're not VAT registered), the
>    registered business name, trading address and shop phone — these have
>    to be on the receipt by law
> 2. Your product list in a spreadsheet: name, size, barcode, **cost
>    price**, selling price and current stock
> 3. Staff names and roles, and email addresses for the office users
> 4. Which card machine you're using
> 5. Whether you want your own web address (like thipeblinggirl.co.za) or
>    we can host it on ours for free
>
> The product list is the big one and the only part I can't do for you.
> Cost price matters — without it the system can't show profit, and it
> blocks sales priced below cost.
