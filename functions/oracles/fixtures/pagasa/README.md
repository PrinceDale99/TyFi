# PAGASA bulletin fixtures

Real, unedited pages and PDFs used to test the storm-alert parser
(`../../pagasaBulletin.ts`). Nothing here is synthetic.

| File | What it is | Source |
|---|---|---|
| `bulletin_page_no_active_2026-12-21.html` | Bulletin page when PAGASA reports "No Active Tropical Cyclone within the Philippine Area of Responsibility" | `https://www.pagasa.dost.gov.ph/tropical-cyclone-bulletin-iframe`, fetched live on 2026-12-21 |
| `bulletin_page_active_odette_2021-12-16.html` | Bulletin page while Super Typhoon Odette was active: one tab per cyclone, embeds the bulletin PDF | Internet Archive snapshot `20211216082215` of the same URL |
| `bulletin_odette_no02_2021-12-15.pdf` | Bulletin No. 2, TCWS #1 over Eastern Visayas, Central Visayas, Caraga, Northern Mindanao | Internet Archive snapshot `20211216082215` of `https://pubfiles.pagasa.dost.gov.ph/tamss/weather/bulletin_odette.pdf` |
| `bulletin_odette_no24_2021-12-18.pdf` | Bulletin No. 24, TCWS #1-#3 over Palawan only; municipality names `Quezon`, `Rizal`, `Roxas` appear inside parentheses and must not match provinces | same URL, snapshot `20211216` |
| `bulletin_odette_no29F_2021-12-19.pdf` | Final bulletin No. 29F: "All Tropical Cyclone Wind Signals hoisted are now lifted." | same URL, snapshot `20211219091914` |

Public PAGASA publications, kept for testing. Note that the live site only
serves the *current* bulletin, so these archived copies are the only way to
exercise the "signals in force" and "signals lifted" cases offline.
