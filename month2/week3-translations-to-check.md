# Cebuano and Waray lines for a native speaker to check

These lines are on the `/transparency` page. They were not written by a native speaker. Words in `{{ }}` are filled in by the app and must stay as they are. Fix them in `frontend/src/locales/ceb.json` and `war.json`, under `transparency`.

| Key | English | Cebuano | Waray |
|---|---|---|---|
| `menuLink` | Public Records | Publikong Rekord | Publiko nga Rekord |
| `landingLink` | See the public record | Tan-awa ang publikong rekord | Kitaa an publiko nga rekord |
| `back` | Back to TyFi | Balik sa TyFi | Balik ha TyFi |
| `language` | Language | Pinulongan | Yinaknan |
| `title` | Public record of storm payouts | Publikong rekord sa mga bayad sa bagyo | Publiko nga rekord han mga bayad ha bagyo |
| `intro` | Storm alerts, held payouts, cancellations, farmer verifications and paid claims recorded from the TyFi vault. Each entry links to its transaction, so anyone can check it. | Mga narekord nga pahimangno sa bagyo, gipugngan nga bayad, pagkansela, beripikasyon sa mag-uuma ug nabayran nga claim sa TyFi vault. Ang matag rekord adunay link sa transaksyon niini, aron masusi kini ni bisan kinsa. | An mga narekord nga pahimatngon ha bagyo, ginpugngan nga bayad, pagkansela, beripikasyon han parag-uma ngan nabaydan nga claim ha TyFi vault. An kada rekord may link ha transaksyon hini, basi masusi ini ni bisan hin-o. |
| `testnet` | Stellar Testnet. Test funds only, no real value. | Stellar Testnet. Pangsulay nga pondo lamang, walay tinuod nga bili. | Stellar Testnet. Pansari nga pondo la, waray tinuod nga bili. |
| `testNote` | Entries marked “Team test” are test runs by the TyFi team, not real typhoons. | Ang mga rekord nga gimarkahan og “Pagsulay sa team” kay mga pagsulay sa TyFi team, dili tinuod nga bagyo. | An mga rekord nga may marka nga “Pagsari han team” mga pagsari han TyFi team, diri tinuod nga bagyo. |
| `alertSource` | Storm alerts are based on PAGASA’s public bulletins. | Ang mga pahimangno sa bagyo gibase sa mga publikong bulletin sa PAGASA. | An mga pahimatngon ha bagyo ginbasar ha mga publiko nga bulletin han PAGASA. |
| `vault` | Vault contract | Kontrata sa vault | Kontrata han vault |
| `lastUpdated` | Last updated: {{time}} | Kataposang na-update: {{time}} | Kataposan nga na-update: {{time}} |
| `savedNote` | Older entries come from saved records, because the network’s public server keeps events for only about 7 days. | Ang mas karaang mga rekord gikan sa na-save nga mga talaan, kay mga 7 ka adlaw ra tipigan sa publikong server sa network ang mga event. | An mas daan nga mga rekord tikang ha na-save nga mga talaan, kay mga 7 ka adlaw la gintitipigan han publiko nga server han network an mga event. |
| `loading` | Loading… | Nagkarga… | Nagkakarga… |
| `slow` | Showing recent events, straight from the network. Older entries are still loading. | Gipakita ang bag-ong mga event gikan mismo sa network. Nagkarga pa ang mas karaang mga rekord. | Ginpapakita an bag-o nga mga event tikang gud ha network. Nagkakarga pa an mas daan nga mga rekord. |
| `down` | Our server cannot be reached. Only events from the last 7 days are shown. Trying again. | Dili maabot ang among server. Mga event ra sa miaging 7 ka adlaw ang gipakita. Gisulayan pag-usab. | Diri maabot an amon server. Mga event la han nakalabay nga 7 ka adlaw an ginpapakita. Ginsasarihan utro. |
| `stale` | Our server stopped answering. These entries may be out of date. Trying again. | Mihunong pagtubag ang among server. Basin dili na bag-o kining mga rekord. Gisulayan pag-usab. | Inundang pagbaton an amon server. Bangin diri na bag-o ini nga mga rekord. Ginsasarihan utro. |
| `savedOnly` | Our database cannot be read right now. Showing saved records and the last 7 days. | Dili mabasa ang among database karon. Gipakita ang mga na-save nga rekord ug ang miaging 7 ka adlaw. | Diri mabasa an amon database yana. Ginpapakita an mga na-save nga rekord ngan an nakalabay nga 7 ka adlaw. |
| `gap` | Events in ledgers {{from}} to {{to}} were not recorded and may be missing here. | Wala marekord ang mga event sa ledger {{from}} hangtod {{to}} ug basin wala dinhi. | Waray marekord an mga event ha ledger {{from}} ngadto ha {{to}} ngan bangin waray dinhi. |
| `savedFile` | Our server has not answered yet. Showing saved records up to {{time}} and the last 7 days, straight from the network. Trying again. | Wala pa motubag ang among server. Gipakita ang mga na-save nga rekord hangtod {{time}} ug ang miaging 7 ka adlaw gikan mismo sa network. Gisulayan pag-usab. | Waray pa bumaton an amon server. Ginpapakita an mga na-save nga rekord tubtob {{time}} ngan an nakalabay nga 7 ka adlaw tikang gud ha network. Ginsasarihan utro. |
| `savedFileOnly` | Our server has not answered yet, and newer events have not loaded. Showing saved records up to {{time}} only. Trying again. | Wala pa motubag ang among server, ug wala pa makarga ang mas bag-ong mga event. Mga na-save nga rekord ra hangtod {{time}} ang gipakita. Gisulayan pag-usab. | Waray pa bumaton an amon server, ngan waray pa makarga an mas bag-o nga mga event. Mga na-save nga rekord la tubtob {{time}} an ginpapakita. Ginsasarihan utro. |
| `gapWaiting` | Events in ledgers {{from}} to {{to}} cannot be shown until our server answers. | Dili mapakita ang mga event sa ledger {{from}} hangtod {{to}} samtang wala pa motubag ang among server. | Diri maipapakita an mga event ha ledger {{from}} ngadto ha {{to}} samtang waray pa bumaton an amon server. |
| `truncated` | Only the latest {{count}} entries are shown. | Ang kinabag-ohang {{count}} ka rekord ra ang gipakita. | An pinakabag-o nga {{count}} nga rekord la an ginpapakita. |
| `unavailable` | Unavailable | Dili makuha | Diri makuha |
| `retry` | Try again | Sulayi pag-usab | Sarihi utro |
| `txLink` | View transaction on Stellar Expert | Tan-awa ang transaksyon sa Stellar Expert | Kitaa an transaksyon ha Stellar Expert |
| `endTxLink` | View the transaction that ended it | Tan-awa ang transaksyon nga nagtapos niini | Kitaa an transaksyon nga nagtapos hini |
| `newTab` | opens in a new tab | moabli sa bag-ong tab | maabri ha bag-o nga tab |
| `teamTest` | Team test | Pagsulay sa team | Pagsari han team |
| `month1` | Month 1 | Unang Bulan | Siyahan nga Bulan |
| `savedRecord` | Saved record | Na-save nga rekord | Na-save nga rekord |
| `now` | Now | Karon | Yana |
| `earlier` | Earlier | Kaniadto | Hadto |
| `alerts.title` | Active storm alerts | Aktibong mga pahimangno sa bagyo | Aktibo nga mga pahimatngon ha bagyo |
| `alerts.about` | While an alert is active, new cover cannot be bought in that region. | Samtang aktibo ang pahimangno, dili makapalit og bag-ong proteksyon sa maong rehiyon. | Samtang aktibo an pahimatngon, diri makakapalit hin bag-o nga proteksyon hito nga rehiyon. |
| `alerts.empty` | No active storm alerts | Walay aktibong pahimangno sa bagyo | Waray aktibo nga pahimatngon ha bagyo |
| `alerts.checked` | All {{count}} regions were checked. | Nasusi ang tanang {{count}} ka rehiyon. | Nasusi an ngatanan nga {{count}} nga rehiyon. |
| `alerts.someFailed` | Could not check: {{regions}} | Wala masusi: {{regions}} | Waray masusi: {{regions}} |
| `alerts.active` | Storm alert for {{region}}, storm {{storm}}. It ends on {{time}} unless it is lifted sooner. | Pahimangno sa bagyo alang sa {{region}}, bagyo {{storm}}. Matapos kini sa {{time}} gawas kon tangtangon og sayo. | Pahimatngon ha bagyo para ha {{region}}, bagyo {{storm}}. Matatapos ini ha {{time}} gawas kon kuhaon hin mas temprano. |
| `alerts.noTx` | This alert’s transaction is not in our records yet. | Wala pa sa among rekord ang transaksyon niini nga pahimangno. | Waray pa ha amon rekord an transaksyon hini nga pahimatngon. |
| `alerts.past` | Storm alert for {{region}}, storm {{storm}}. | Pahimangno sa bagyo alang sa {{region}}, bagyo {{storm}}. | Pahimatngon ha bagyo para ha {{region}}, bagyo {{storm}}. |
| `alerts.status.active` | Active | Aktibo | Aktibo |
| `alerts.status.cleared` | Lifted on {{time}} | Gitangtang niadtong {{time}} | Ginkuha han {{time}} |
| `alerts.status.replaced` | Replaced by a newer alert | Gipulihan og mas bag-ong pahimangno | Ginsaliwnan hin mas bag-o nga pahimatngon |
| `alerts.status.expired` | Expired by itself on {{time}} | Nag-expire sa iyang kaugalingon niadtong {{time}} | Nag-expire ha iya la kalugaringon han {{time}} |
| `alerts.status.ended` | No longer active | Dili na aktibo | Diri na aktibo |
| `alerts.status.unknown` | Current state unavailable | Dili makuha ang kasamtangang kahimtang | Diri makuha an yana nga kahimtang |
| `holds.title` | Held payouts | Gipugngan nga mga bayad | Ginpugngan nga mga bayad |
| `holds.about` | After a storm report, payouts wait for a review period. The co-op guardians can cancel a wrong report during that time. | Human sa report sa bagyo, maghulat una ang mga bayad alang sa panahon sa pagsusi. Mahimong kanselahon sa mga guardian sa kooperatiba ang sayop nga report niana nga panahon. | Katapos han report han bagyo, mahulat anay an mga bayad para ha panahon han pagsusi. Puyde kanselahon han mga guardian han kooperatiba an sayop nga report hito nga panahon. |
| `holds.window` | Review period for new reports: {{duration}} | Panahon sa pagsusi alang sa bag-ong mga report: {{duration}} | Panahon han pagsusi para ha bag-o nga mga report: {{duration}} |
| `holds.empty` | No payouts are being held now | Walay gipugngan nga bayad karon | Waray ginpugngan nga bayad yana |
| `holds.entry` | Payouts for storm {{storm}} in {{region}} were put on hold. | Gipugngan una ang mga bayad alang sa bagyo {{storm}} sa {{region}}. | Ginpugngan anay an mga bayad para ha bagyo {{storm}} ha {{region}}. |
| `holds.release` | Review period ends: {{time}} | Matapos ang pagsusi: {{time}} | Matatapos an pagsusi: {{time}} |
| `holds.releasePast` | Review period ended: {{time}} | Natapos ang pagsusi: {{time}} | Natapos an pagsusi: {{time}} |
| `holds.countdown` | Time left: {{time}} | Nahibiling oras: {{time}} | Nahibibilin nga oras: {{time}} |
| `holds.status.held` | On hold | Gipugngan | Ginpugngan |
| `holds.status.open` | Window ended, open for claims | Tapos na ang pagsusi, abli na alang sa claim | Tapos na an pagsusi, abri na para ha claim |
| `holds.status.released` | Released | Gibuhian na | Ginbuhian na |
| `holds.status.cancelled` | Cancelled by guardians | Gikanselar sa mga guardian | Ginkansela han mga guardian |
| `holds.status.replaced` | Replaced by a newer report | Gipulihan og mas bag-ong report | Ginsaliwnan hin mas bag-o nga report |
| `holds.status.checking` | Checking the vault… | Gisusi ang vault… | Ginsususi an vault… |
| `holds.status.unavailable` | Current state unavailable | Dili makuha ang kasamtangang kahimtang | Diri makuha an yana nga kahimtang |
| `damage` | Reported damage: {{percent}}% | Gireport nga kadaot: {{percent}}% | Ginreport nga kadaot: {{percent}}% |
| `cancels.title` | Guardian cancellations | Mga pagkansela sa guardian | Mga pagkansela han guardian |
| `cancels.empty` | No cancellations | Walay pagkansela | Waray pagkansela |
| `cancels.entry` | The co-op guardians cancelled the report for storm {{storm}} in {{region}}. Nothing was paid on that report. | Gikanselar sa mga guardian sa kooperatiba ang report alang sa bagyo {{storm}} sa {{region}}. Walay gibayad base niana nga report. | Ginkansela han mga guardian han kooperatiba an report para ha bagyo {{storm}} ha {{region}}. Waray ginbayad base hito nga report. |
| `verifications.title` | Farmer verifications | Mga beripikasyon sa mag-uuma | Mga beripikasyon han parag-uma |
| `verifications.empty` | No verifications | Walay beripikasyon | Waray beripikasyon |
| `verifications.entry` | The co-op verified farmer {{farmer}}. | Gi-verify sa kooperatiba ang mag-uuma {{farmer}}. | Gin-verify han kooperatiba an parag-uma {{farmer}}. |
| `verifications.removed` | The co-op removed the verification of farmer {{farmer}}. | Gitangtang sa kooperatiba ang beripikasyon sa mag-uuma {{farmer}}. | Ginkuha han kooperatiba an beripikasyon han parag-uma {{farmer}}. |
| `verifications.verified` | Verified | Na-verify | Na-verify |
| `verifications.unverified` | Verification removed | Gitangtang ang beripikasyon | Ginkuha an beripikasyon |
| `verifications.about` | Verifications made before January 2027 come from the transactions listed in our test records, so this list may not include every early one. | Ang mga beripikasyon sa wala pa ang Enero 2027 gikan sa mga transaksyon nga nalista sa among mga rekord sa pagsulay, busa basin dili kompleto ang mga nauna. | An mga beripikasyon antes han Enero 2027 tikang ha mga transaksyon nga nakalista ha amon mga rekord han pagsari, salit bangin diri kompleto an mga nauna. |
| `claims.title` | Paid claims | Nabayran nga mga claim | Nabaydan nga mga claim |
| `claims.empty` | No paid claims | Walay nabayran nga claim | Waray nabaydan nga claim |
| `claims.entry` | Farmer {{farmer}} was paid for storm {{storm}} on farm {{farm}}. | Gibayran ang mag-uuma {{farmer}} alang sa bagyo {{storm}} sa umahan nga {{farm}}. | Ginbaydan an parag-uma {{farmer}} para ha bagyo {{storm}} ha uma nga {{farm}}. |
| `claims.amount` | Amount paid: {{amount}} XLM | Kantidad nga gibayad: {{amount}} XLM | Kantidad nga ginbayad: {{amount}} XLM |
| `duration.seconds` | {{n}} seconds | {{n}} ka segundo | {{n}} nga segundo |
| `duration.minutes` | {{n}} minutes | {{n}} ka minuto | {{n}} nga minuto |
| `duration.hours` | {{n}} hours | {{n}} ka oras | {{n}} nga oras |
| `duration.days` | {{n}} days | {{n}} ka adlaw | {{n}} nga adlaw |
