# Setting up a till

One laptop, one Epson TM-T88V, one cash drawer, one scanner.
About 30 minutes once you have done it before.

Do the **domain** first if you are going to use one, so you set `origins`
once per till instead of visiting all three again.

---

## What differs between tills

Almost nothing. Everything below is identical on every machine except:

| | |
|---|---|
| **The till account** | `till1@` / `till2@` / `till3@` — this is what makes the laptop Till 1, 2 or 3 |
| `columns` in `bridge.config.json` | only if that printer is a different model. The `####` bar on the test slip tells you. |

The till account carries a `till_id` claim, so the machine's identity comes
from the account it signs in with. There is no button for a cashier to get
wrong.

---

## Before you travel

On a USB stick:

- [ ] **Node.js LTS** installer
- [ ] **Google Chrome** offline installer
- [ ] **Epson APD** driver (`APD_513_T88V_EWM_e`)
- [ ] The `bridge` folder from this repo
- [ ] A spare till roll

Written down:

- [ ] The till account email + password for this machine (`CREDENTIALS.local.md`)
- [ ] The app's URL

Don't plan on downloading 70MB of driver over shop wifi three times.

---

## 1. Windows basics

Install **Node LTS** and **Chrome**. Make Chrome the default browser.

Check Node landed, in a **new** PowerShell window:

```powershell
node --version
```

> PowerShell, not Command Prompt. If the prompt does not start with `PS`,
> type `powershell` and press Enter. Half the errors on this project have
> been commands typed into the wrong shell.

## 2. Epson driver

Printer plugged in by USB and **powered on first**, then run the APD
installer **as administrator**.

## 3. Prove the driver on its own

`Win + R` → `control printers` → right-click the Epson → **Printer
properties** → **Print Test Page**.

Paper out → continue. Nothing → stop. It is the driver or the cable, and
nothing below this line will help.

## 4. Share the printer

The bridge writes raw bytes to a shared queue, so it needs a share name.
One command, in an **administrator** PowerShell:

```powershell
Set-Printer -Name "EPSON TM-T88V Receipt" -Shared $true -ShareName "POS80"
Get-Printer | Select-Object Name, Shared, ShareName
```

The Epson row must read `True` and `POS80`. (The queue may be called
`EPSON TM-T88V Receipt5` if APD 5 was installed — use whichever name
appears.)

No spaces in the share name. `POS 80` fails with an unhelpful error.

## 5. Cash drawer

Into the **`DK` port on the printer** — the RJ11 socket on the back of the
Epson, not on the laptop. The drawer has no intelligence: the printer sends
it a pulse.

## 6. Install the bridge

Copy the `bridge` folder off the USB to the Desktop. Open PowerShell **in
that folder**: click the address bar in Explorer, type `powershell`, Enter.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\install-windows.ps1
```

It installs to `C:\BeautyPOS\bridge`, registers a Scheduled Task so the
bridge starts hidden at every logon and restarts itself if it dies, then
prints a test slip.

> **It will not overwrite an existing `bridge.config.json`.** That protects
> a working till, but if you are reinstalling over an old setup, delete
> that file first or you will keep the old settings.

Give it up to 30 seconds. Cold start through Task Scheduler is not instant.

```powershell
Invoke-RestMethod http://localhost:8080/health
```

Expect:

```
transport : share
target    : \\localhost\POS80
columns   : 42
```

## 7. Prove the hardware

```powershell
cd C:\BeautyPOS\bridge
node test-print.mjs
```

- [ ] Slip prints
- [ ] **Drawer opens**
- [ ] `####` bar reaches both paper edges (wraps → change `columns`)

Then the wear test. **Do this on every printer** — they are second-hand and
the autocutter is the part that fails:

```powershell
node test-print.mjs 25
```

- [ ] All 25 cut cleanly
- [ ] No white **vertical** lines through the black block (horizontal gaps
      between the four bars are normal)
- [ ] Slip 25 is no fainter than slip 1

## 8. Connect the till

Chrome → the app URL → **Connect this till** → that machine's till account.

The login screen must then show the till name as a **fixed label**. If you
still see three buttons, the account did not connect.

## 9. Sell something real

PIN → open the shift with a float → scan a product → **Pay** → **Cash**.

- [ ] Receipt prints
- [ ] Drawer kicks as the sale completes
- [ ] Slip names the right till
- [ ] Sale appears on the Overview screen

## 10. Reboot test

Restart, sign in, and sell again **without opening a terminal**. That is
the only proof the Scheduled Task is doing its job.

The bridge takes 10–30 seconds after logon to come up. A first sale in that
window says "Print service is not running" — wait a moment and press **Try
again**. That is normal, not a fault.

---

## When something is wrong

The till shows the bridge's own words, not a status code.

| On the till | Cause |
|---|---|
| `Print service is not running on this till` | Bridge not started yet, or Node missing |
| `Bad or missing X-Bridge-Token` | `token` differs between `bridge.config.json` and the Vercel env var |
| `Origin not allowed` | The app's URL is missing from `origins` — or has a trailing slash, which never matches |
| `Could not write to \\localhost\POS80` | Share name wrong or has a space |
| Everything wraps onto two lines | `columns` is wrong — check the `####` bar |
| Slip prints, drawer dead | Drawer in the wrong socket, or not in the printer's `DK` port |
| Login shows three till buttons | This machine has not connected a till account |
| Pages of garbage | Only applies to serial printers — the COM port's baud was changed by something else |

A failed print never fails a sale. The money is recorded first, the till
offers **Try again**, and the slip can be reprinted from Sales.

---

## Changing the app's URL later

When you move to a real domain, every till needs its `origins` updated:

```json
"origins": [
  "http://localhost:3000",
  "https://thipe-pos.vercel.app",
  "https://your-new-domain"
]
```

Keep the old URL in the list during the switchover. Restart the bridge
afterwards — it reads the config once, at startup:

```powershell
Stop-ScheduledTask 'BeautyPOS Print Bridge'
Start-ScheduledTask 'BeautyPOS Print Bridge'
```
