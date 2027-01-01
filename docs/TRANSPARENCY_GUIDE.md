# How to check the TyFi public record

This guide is for reviewers, co-op officers and farmers. You do not need a wallet, an account or any blockchain knowledge.

**Everything here is on Stellar Testnet. The funds are for testing and have no real value.**

## 1. Open the page

Go to `/transparency` on the TyFi site, or choose **See the public record** on the home page. Signed-in testnet users will also find **Public Records** in the app menu. You can change the language at the top right.

The page only reads. It has no button that signs or sends anything.

If our server is asleep, the page shows recent events first and adds the older ones when the server wakes. This can take about 40 seconds.

## 2. What each section shows

| Section | What it means |
|---|---|
| **Active storm alerts** | Regions where new cover cannot be bought right now. The page asks the vault about all 18 regions. Ended alerts are listed under "Earlier". |
| **Held payouts** | After a storm report, payouts wait for a review period. A countdown shows the time left. |
| **Guardian cancellations** | Reports that the co-op guardians stopped during the review period. |
| **Farmer verifications** | Farmers the co-op confirmed. Early ones come from our test records, so the list may not be complete. |
| **Paid claims** | Money the vault paid to a farmer. |

Words you may see:

- **Window ended, open for claims:** the review period is over and the vault says farmers can claim. This happens by itself, so there is no transaction to link to.
- **Reported damage** is what the storm report said. **Amount paid** is what the farmer received. They are different numbers.
- **Team test:** a test run by the TyFi team, not a real typhoon.
- **Month 1:** from the first month of the project (before December 2026).
- **Saved record:** the network's public server keeps events for only about 7 days. We saved older ones, and you can still check each one on Stellar Expert.
- **Unavailable:** we could not read the information. It does not mean "none".

Times are Philippine time. Stellar Expert shows UTC, which is 8 hours behind.

## 3. Check an entry yourself

Stellar Expert is a public website that TyFi does not run. Each entry has a **View transaction on Stellar Expert** link. On the page that opens, check three things first:

1. **Status** is "Successful".
2. **Processed** is the same time as on our page, minus 8 hours.
3. The line with **invoked contract** names our vault, `CARO…CQZR`. Click it to see the full address: `CARODUWJWUBI5UPKQCAVGT7GXKJN65ZDVEOPSYCWPBGC6F5MYQJXCQZR`.

The same line shows what was done. Compare it with the examples below. (Ignore endings such as `sym`, `u32` and `i128`; they only name the type of value.)

### A storm alert
Example: [Eastern Visayas, 21 December 2026](https://stellar.expert/explorer/testnet/tx/a82de0c8318f7d2bcd2d371aa4200000bfcf5fbbed1d92a062a540c95d564764)

- Look for `set_storm_alert(…, "Eastern_Visayas", "SIMULATED", 1797891635)`: the region, the storm and the time the alert would expire. That last number counts seconds since 1970; any "Unix time converter" turns it into a date.
- The [transaction that ended it](https://stellar.expert/explorer/testnet/tx/8e9c3c7a1a5a593c331110ae2f645e063af3a2a57bd1fe59ac1c51cdb13fc7be) names the same region.
- An alert can also end by itself at its expiry time. Then there is no second transaction.

### A held payout
Example: [storm W2A, 25 December 2026](https://stellar.expert/explorer/testnet/tx/c8d6142d6139fa26db69b7512ed1ef1937ffdff8fec84630835308a8cd46c0f9)

- Look for `submit_weather_report(…, "W2A_669705be11e59713", "Eastern_Visayas", 80, 160)`. The `80` is the reported damage in percent. This report is what put the payouts on hold.
- It was processed at 09:43 UTC, which is 5:43 PM in the Philippines. The review period was 10 minutes, so our page says it ended at 5:53 PM.

### A cancellation
Example: [storm W2B, 25 December 2026](https://stellar.expert/explorer/testnet/tx/572f0390f5633ba1e811f7704538f223312008f668d15ad7e95747c064b21e8d)

- Look for `guardian_cancel_hold(…, "W2B_45405a0fb535217b", "Eastern_Visayas")`. The long codes before the storm name are the two guardians' keys and signatures.
- Our page shows this storm twice under Held payouts: the false report of 100% that was cancelled, and the corrected report of 40% that came after it.

### A paid claim
Example: [200 XLM, 25 December 2026](https://stellar.expert/explorer/testnet/tx/ec30638433d429a1c4410d152f9c1664dde497d2742c15344b5f467817056a7f)

- Look for `claim_payout(GBF7…I7KM, "W1_FARM_1", "Wet_Season_2026", "W2A_669705be11e59713") → 2000000000`: the farmer, the farm, the season, the storm and the amount paid.
- The amount is in stroops, the smallest unit. Divide by 10,000,000: `2000000000` is 200 XLM.

If anything on the page does not match Stellar Expert, Stellar Expert is right. Please tell us.
