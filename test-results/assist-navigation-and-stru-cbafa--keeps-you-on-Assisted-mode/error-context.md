# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: assist.spec.ts >> navigation and structure >> activating the skip link keeps you on Assisted mode
- Location: e2e/assist.spec.ts:232:3

# Error details

```
Error: expect(received).toBe(expected) // Object.is equality

Expected: "Assisted mode"
Received: "Is your home over-assessed?"
```

# Page snapshot

```yaml
- generic [ref=e2]:
  - link "Skip to content" [ref=e3] [cursor=pointer]:
    - /url: "#main"
  - banner [ref=e4]:
    - generic [ref=e5]:
      - link "Donna, home" [ref=e6] [cursor=pointer]:
        - /url: "#tool"
        - img "Donna" [ref=e7]
        - generic [ref=e12]: Donna
      - navigation "Main" [ref=e13]:
        - list [ref=e14]:
          - listitem [ref=e15]:
            - link "Tool" [ref=e16] [cursor=pointer]:
              - /url: "#tool"
          - listitem [ref=e17]:
            - link "About" [ref=e18] [cursor=pointer]:
              - /url: "#about"
      - button "Switch to dark theme" [ref=e19] [cursor=pointer]
  - main [ref=e22]:
    - generic [ref=e23]:
      - generic [ref=e24]:
        - heading "Is your home over-assessed?" [active] [level=1] [ref=e25]
        - paragraph [ref=e26]: Boston homeowners can challenge an unfair assessment themselves — no appraiser, no attorney, no fee. Find your property, see what comparable homes actually sold for, and prepare the application in the next few minutes.
        - paragraph [ref=e27]:
          - generic [ref=e28]: Free
          - generic [ref=e29]: No account
          - generic [ref=e30]: Nothing leaves your browser
      - region "Find your property" [ref=e32]:
        - generic [ref=e33]:
          - generic [aria-hidden] [ref=e34]: "01"
          - heading "Find your property" [level=2] [ref=e35]
        - paragraph [ref=e36]: Type your street address as it appears on your tax bill. Searching is anonymous — nothing you type is saved, and nothing identifies you.
        - generic [ref=e37]:
          - search [ref=e38]:
            - generic [ref=e39]: Street address
            - generic [ref=e40]:
              - searchbox "Street address" [ref=e41]
              - button "Search" [ref=e42] [cursor=pointer]
            - paragraph [ref=e43]: A street name on its own works well — try “Westford”, “Pratt”, or “Adella”.
          - status [ref=e44]
          - generic [ref=e46]:
            - paragraph [ref=e47]: "Example: 3 Westford St, Allston"
            - paragraph [ref=e49]: This page opened on a real property so you can see how the tool works before you search for your own. Everything below is worked out from its public record.
      - region "What the city has on record" [ref=e51]:
        - generic [ref=e52]:
          - generic [aria-hidden] [ref=e53]: "02"
          - heading "What the city has on record" [level=2] [ref=e54]
        - paragraph [ref=e55]: These are the figures the city holds for your property, and the value your tax bill is calculated from. Check every line against the bill itself — a wrong square footage or year built is a reason to ask for an abatement on its own.
        - generic [ref=e57]:
          - paragraph [ref=e58]: 3 Westford St, Allston
          - paragraph [ref=e59]: Single Fam Dwelling · Fiscal year 2026, valued as of January 1, 2025
          - generic [ref=e60]:
            - generic [ref=e61]:
              - term [ref=e62]: FY2026 assessed value
              - definition [ref=e63]: $902,600
              - paragraph [ref=e64]: What the city says it was worth on January 1, 2025
            - generic [ref=e65]:
              - term [ref=e66]: Building value
              - definition [ref=e67]: $614,600
            - generic [ref=e68]:
              - term [ref=e69]: Land value
              - definition [ref=e70]: $288,000
            - generic [ref=e71]:
              - term [ref=e72]: Living area
              - definition [ref=e73]: 1,410 sq ft
            - generic [ref=e74]:
              - term [ref=e75]: Year built
              - definition [ref=e76]: "1911"
            - generic [ref=e77]:
              - term [ref=e78]: Year remodelled
              - definition [ref=e79]: "2024"
              - paragraph [ref=e80]: A recorded remodel usually lifts the assessment
            - generic [ref=e81]:
              - term [ref=e82]: Parcel ID
              - definition [ref=e83]: "2201050000"
              - paragraph [ref=e84]: Use this on Form 128.
            - generic [ref=e85]:
              - term [ref=e86]: Lot size
              - definition [ref=e87]: 3,828 sq ft
            - generic [ref=e88]:
              - term [ref=e89]: Recorded condition
              - definition [ref=e90]: Average
            - generic [ref=e91]:
              - term [ref=e92]: Bedrooms
              - definition [ref=e93]: "3"
            - generic [ref=e94]:
              - term [ref=e95]: Bathrooms
              - definition [ref=e96]: "2.5"
            - generic [ref=e97]:
              - term [ref=e98]: Annual tax
              - definition [ref=e99]: $11,192
              - paragraph [ref=e100]: Gross tax before any exemptions.
            - generic [ref=e101]:
              - term [ref=e102]: Residential exemption
              - definition [ref=e103]: Applied
              - paragraph [ref=e104]: You already receive this owner-occupant discount.
          - generic [ref=e105]:
            - heading "How the assessment has moved" [level=3] [ref=e106]
            - table "Assessed value by fiscal year, newest first, with the change on the year before." [ref=e108]:
              - caption [ref=e109]: Assessed value by fiscal year, newest first, with the change on the year before.
              - rowgroup [ref=e110]:
                - row [ref=e111]:
                  - columnheader "Fiscal year" [ref=e112]
                  - columnheader "Assessed value" [ref=e113]
                  - columnheader "Change" [ref=e114]
              - rowgroup [ref=e115]:
                - row [ref=e116]:
                  - rowheader "FY2026" [ref=e117]
                  - cell "$902,600" [ref=e118]
                  - cell "+7.9%" [ref=e119]
                - row [ref=e120]:
                  - rowheader "FY2025" [ref=e121]
                  - cell "$836,500" [ref=e122]
                  - cell "+18.6%" [ref=e123]
                - row [ref=e124]:
                  - rowheader "FY2024" [ref=e125]
                  - cell "$705,200" [ref=e126]
                  - cell "−9.0%" [ref=e127]
                - row [ref=e128]:
                  - rowheader "FY2023" [ref=e129]
                  - cell "$775,200" [ref=e130]
                  - cell "+2.0%" [ref=e131]
                - row [ref=e132]:
                  - rowheader "FY2022" [ref=e133]
                  - cell "$759,900" [ref=e134]
                  - cell "+1.5%" [ref=e135]
                - row [ref=e136]:
                  - rowheader "FY2021" [ref=e137]
                  - cell "$749,000" [ref=e138]
                  - cell "—" [ref=e139]
          - generic [ref=e140]:
            - heading "2 things worth checking against the building itself" [level=3] [ref=e141]
            - paragraph [ref=e142]: The cheapest abatement to win is the one where the record is simply wrong. None of these is a finding — only you can see the property.
            - list [ref=e143]:
              - listitem [ref=e144]:
                - generic [ref=e145]:
                  - paragraph [ref=e146]: The record shows a remodel in 2024
                  - generic [ref=e147]:
                    - paragraph [ref=e148]: A recorded remodel usually lifts the assessment, and it is one of the most common reasons a value jumps.
                    - paragraph [ref=e149]: Was that work actually done, and was it as extensive as the record implies? If the work was routine repair rather than improvement, say so in the application.
              - listitem [ref=e150]:
                - generic [ref=e151]:
                  - paragraph [ref=e152]: A permit lines up with the recorded remodel
                  - generic [ref=e153]:
                    - paragraph [ref=e154]: A permit was issued on 2024-01-18. The record shows a remodel in 2024.
                    - paragraph [ref=e155]: If the permitted work cost far less than the rise in your assessment, that gap is worth putting in front of the assessors.
      - region "Your situation" [ref=e157]:
        - generic [ref=e158]:
          - generic [aria-hidden] [ref=e159]: "03"
          - heading "Your situation" [level=2] [ref=e160]
        - paragraph [ref=e161]: Five questions, all optional. They decide which ground your application should argue, and the answers never leave your browser.
        - generic [ref=e162]:
          - generic [ref=e163]:
            - group "Do you live in this property as your main home?" [ref=e164]:
              - paragraph [ref=e166]: Owner-occupants can claim the residential exemption, which is often worth more than an abatement.
              - generic [ref=e167]:
                - generic [ref=e168]:
                  - radio "Yes" [ref=e169]
                  - generic [ref=e170] [cursor=pointer]: "Yes"
                - generic [ref=e171]:
                  - radio "No" [ref=e172]
                  - generic [ref=e173] [cursor=pointer]: "No"
                - generic [ref=e174]:
                  - radio "Not sure" [checked] [ref=e175]
                  - generic [ref=e176] [cursor=pointer]: Not sure
            - group "Is the assessed value more than you could sell the property for?" [ref=e177]:
              - paragraph [ref=e179]: That is overvaluation, the ground most abatements are actually won on.
              - generic [ref=e180]:
                - generic [ref=e181]:
                  - radio "Yes" [ref=e182]
                  - generic [ref=e183] [cursor=pointer]: "Yes"
                - generic [ref=e184]:
                  - radio "No" [ref=e185]
                  - generic [ref=e186] [cursor=pointer]: "No"
                - generic [ref=e187]:
                  - radio "Not sure" [checked] [ref=e188]
                  - generic [ref=e189] [cursor=pointer]: Not sure
            - group "Did you buy the property in the last two years?" [ref=e190]:
              - paragraph [ref=e192]: What you actually paid is the strongest single piece of evidence of what it is worth.
              - generic [ref=e193]:
                - generic [ref=e194]:
                  - radio "Yes" [ref=e195]
                  - generic [ref=e196] [cursor=pointer]: "Yes"
                - generic [ref=e197]:
                  - radio "No" [ref=e198]
                  - generic [ref=e199] [cursor=pointer]: "No"
                - generic [ref=e200]:
                  - radio "Not sure" [checked] [ref=e201]
                  - generic [ref=e202] [cursor=pointer]: Not sure
            - group "Is anything in the city’s record of your property wrong?" [ref=e203]:
              - paragraph [ref=e205]: A wrong square footage, room count or year built is the easiest kind of abatement to win. Step 02 lists what the city holds.
              - generic [ref=e206]:
                - generic [ref=e207]:
                  - radio "Yes" [ref=e208]
                  - generic [ref=e209] [cursor=pointer]: "Yes"
                - generic [ref=e210]:
                  - radio "No" [ref=e211]
                  - generic [ref=e212] [cursor=pointer]: "No"
                - generic [ref=e213]:
                  - radio "Not sure" [checked] [ref=e214]
                  - generic [ref=e215] [cursor=pointer]: Not sure
            - group "Does the property need major repairs, or have problems a buyer would see?" [ref=e216]:
              - paragraph [ref=e218]: Condition is part of fair cash value, and the record may not reflect it. Photographs are good evidence.
              - generic [ref=e219]:
                - generic [ref=e220]:
                  - radio "Yes" [ref=e221]
                  - generic [ref=e222] [cursor=pointer]: "Yes"
                - generic [ref=e223]:
                  - radio "No" [ref=e224]
                  - generic [ref=e225] [cursor=pointer]: "No"
                - generic [ref=e226]:
                  - radio "Not sure" [checked] [ref=e227]
                  - generic [ref=e228] [cursor=pointer]: Not sure
          - generic [ref=e229]:
            - heading "Which ground fits your case" [level=3] [ref=e230]
            - paragraph [ref=e231]: Massachusetts recognises more than one ground, and they are not equally winnable. This is how yours look on what we know so far.
            - list [ref=e232]:
              - listitem [ref=e233]:
                - paragraph [ref=e234]:
                  - generic [ref=e235]: Worth arguing
                  - generic [ref=e236]: The assessment is higher than the property is worth
                - paragraph [ref=e237]: Worth arguing because comparable sales point to a lower value.
                - paragraph [ref=e238]: "What you would need: Sales of comparable properties close to that January 1, a recent arm’s-length purchase of the property itself, or an appraisal."
              - listitem [ref=e239]:
                - paragraph [ref=e240]:
                  - generic [ref=e241]: Possible
                  - generic [ref=e242]: The city’s record of the property is wrong
                - paragraph [ref=e243]: There are 2 things in the record worth checking against the building itself.
                - paragraph [ref=e244]: "What you would need: The correct figure, and how you know it: a floor plan, a survey, photographs, or a measurement you took yourself."
              - listitem [ref=e245]:
                - paragraph [ref=e246]:
                  - generic [ref=e247]: Possible
                  - generic [ref=e248]: The property is assessed at a higher share of value than others
                - paragraph [ref=e249]: Your property is assessed at a higher rate per square foot than comparable homes of the same type. That inconsistency is worth putting to the local assessors, but it is not by itself a winning ground on appeal.
                - paragraph [ref=e250]: "What you would need: Evidence of a widespread, deliberate scheme across a class of property. The Appellate Tax Board rejects claims built only on nearby assessed values."
              - listitem [ref=e251]:
                - paragraph [ref=e252]:
                  - generic [ref=e253]: Unlikely to help
                  - generic [ref=e254]: A statutory exemption was not applied
                - paragraph [ref=e255]: The residential exemption is already applied. Other personal exemptions may still be open to you.
                - paragraph [ref=e256]: "What you would need: Proof that you own and live in the property, and of any qualifying status."
            - generic [ref=e257]:
              - paragraph [ref=e258]: About disproportionate assessment
              - paragraph [ref=e260]: To win on disproportionate assessment in Massachusetts you must prove the assessors ran an intentional, widespread scheme of under-assessing other properties. The Appellate Tax Board routinely rejects applications that rest on the assessed values of a few nearby homes. An equity comparison can still help persuade a local Board of Assessors, but overvaluation — backed by comparable sales — is the ground a homeowner is far more likely to win on.
      - region "What your property is worth" [ref=e262]:
        - generic [ref=e263]:
          - generic [aria-hidden] [ref=e264]: "04"
          - heading "What your property is worth" [level=2] [ref=e265]
        - paragraph [ref=e266]: An abatement turns on what the property was worth on January 1 before the fiscal year. The strongest answer to that comes from what comparable homes actually sold for, so that is what this starts with.
        - generic [ref=e268]:
          - generic [ref=e269]:
            - paragraph [ref=e270]:
              - generic [ref=e271]: Above what the sales support · estimate
              - generic [ref=e272]: Moderate evidence
            - paragraph [ref=e277]: Assessed $16,069 above the range
            - paragraph [ref=e278]:
              - text: 3 comparable sales, adjusted to your property and to January 1, 2025, point to a value of about
              - strong [ref=e279]: $879,448
              - text: ", in a range of $840,358 to $886,531. The city assesses it at $902,600. At your current tax rate the gap above that range is roughly $199 of property tax a year."
            - paragraph [ref=e285]:
              - generic [ref=e286]: Sales support $840,358 to $886,531
              - generic [ref=e287]: Assessed $902,600
            - paragraph [ref=e288]: This is an estimate from public records, not an appraisal and not a prediction. Only the Board of Assessors can grant an abatement.
          - generic [ref=e289]:
            - paragraph [ref=e290]: A model of size, age and condition fitted to 62 nearby sales did not explain enough of the variation in price to be relied on. Sales are compared on price per square foot instead, and brought forward to the valuation date at 11.4% a year, measured from 62 local sales.
            - paragraph [ref=e291]: "Market movement applied: 11.4% a year. Comparable sales are drawn from the 3 years before the valuation date."
          - heading "The 3 comparable sales, and every adjustment" [level=3] [ref=e292]
          - paragraph [ref=e293]: Each is the same property type, within 25% of your floor area, within 15 years of your year built, and within a mile. An adjustment you cannot check is one you cannot defend, so every one is shown.
          - list [ref=e294]:
            - listitem [ref=e295]:
              - paragraph [ref=e296]:
                - generic [ref=e297]: 31 Bradbury St, Allston
                - generic [ref=e298]: sold June 7, 2024 for $732,000
              - paragraph [ref=e299]: 1,248 sq ft · built 1910 · 0.28 miles away
              - generic [ref=e300]:
                - generic [ref=e301]:
                  - term [ref=e302]: Time to January 1
                  - definition [ref=e303]: +$46,405
                  - definition [ref=e304]: yours valuation date, theirs 7 months earlier
                - generic [ref=e305]:
                  - term [ref=e306]: Floor area, at this sale’s price per square foot
                  - definition [ref=e307]: +$101,043
                  - definition [ref=e308]: yours 1,410 sq ft, theirs 1,248 sq ft
              - paragraph [ref=e309]: "Adjusted to your property: $879,448"
            - listitem [ref=e310]:
              - paragraph [ref=e311]:
                - generic [ref=e312]: 42 Saunders St, Allston
                - generic [ref=e313]: sold December 15, 2023 for $850,000
              - paragraph [ref=e314]: 1,675 sq ft · built 1900 · 0.70 miles away
              - generic [ref=e315]:
                - generic [ref=e316]:
                  - term [ref=e317]: Time to January 1
                  - definition [ref=e318]: +$101,860
                  - definition [ref=e319]: yours valuation date, theirs 13 months earlier
                - generic [ref=e320]:
                  - term [ref=e321]: Floor area, at this sale’s price per square foot
                  - definition [ref=e322]: −$150,593
                  - definition [ref=e323]: yours 1,410 sq ft, theirs 1,675 sq ft
              - paragraph [ref=e324]: "Adjusted to your property: $801,268"
            - listitem [ref=e325]:
              - paragraph [ref=e326]:
                - generic [ref=e327]: 26 Windom St, Allston
                - generic [ref=e328]: sold December 29, 2022 for $601,000
              - paragraph [ref=e329]: 1,178 sq ft · built 1900 · 0.55 miles away
              - generic [ref=e330]:
                - generic [ref=e331]:
                  - term [ref=e332]: Time to January 1
                  - definition [ref=e333]: +$145,580
                  - definition [ref=e334]: yours valuation date, theirs 24 months earlier
                - generic [ref=e335]:
                  - term [ref=e336]: Floor area, at this sale’s price per square foot
                  - definition [ref=e337]: +$147,034
                  - definition [ref=e338]: yours 1,410 sq ft, theirs 1,178 sq ft
              - paragraph [ref=e339]: "Adjusted to your property: $893,614"
          - button "Show the 6 transfers we left out" [ref=e341] [cursor=pointer]
          - group [ref=e342]:
            - generic "How confident is this, and why" [ref=e343] [cursor=pointer]
          - generic [ref=e344]:
            - 'heading "Supporting: how your assessment compares with similar homes" [level=3] [ref=e345]'
            - paragraph [ref=e346]: This compares what the city assessed you at against what it assessed comparable homes at. It can show an inconsistency worth raising with the local assessors, but on appeal it supports only the disproportionate-assessment ground, which requires proof of a deliberate scheme. Treat it as support for the valuation above, not as a case on its own.
            - generic [ref=e347]:
              - paragraph [ref=e348]:
                - generic [ref=e349]: Out of line with similar homes
                - generic [ref=e350]: Moderate evidence
              - paragraph [ref=e355]:
                - text: Your property is assessed at
                - strong [ref=e356]: $640.14
                - text: per square foot. The median across 64 comparable single fam dwelling properties nearby is $546.12, ranging from $490.02 to $621.13. That puts yours 17.2% above the median and above the top of the range.
              - generic [ref=e357]:
                - generic [ref=e358]:
                  - term [ref=e359]: Your value per sq ft
                  - definition [ref=e360]: $640.14
                  - paragraph [ref=e361]: $902,600 ÷ 1,410 sq ft
                - generic [ref=e362]:
                  - term [ref=e363]: Median of 64
                  - definition [ref=e364]: $546.12
                  - paragraph [ref=e365]: The middle value, so one outlier cannot move it
                - generic [ref=e366]:
                  - term [ref=e367]: At that median rate
                  - definition [ref=e368]: $770,034
                  - paragraph [ref=e369]: $546.12 × 1,410 sq ft
              - heading "The 64 comparable properties used" [level=3] [ref=e370]
              - paragraph [ref=e371]: Each is the same property type, within 25% of your floor area and within 15 years of your year built, listed cheapest per square foot first. This comparison needs at least 5.
              - region "The 64 comparable properties used" [ref=e372]:
                - table "Comparable properties used in this comparison, with assessed value, floor area, year built, and assessed value per square foot. Your own property is the last row." [ref=e373]:
                  - caption [ref=e374]: Comparable properties used in this comparison, with assessed value, floor area, year built, and assessed value per square foot. Your own property is the last row.
                  - rowgroup [ref=e375]:
                    - row [ref=e376]:
                      - columnheader "Address" [ref=e377]
                      - columnheader "Assessed" [ref=e378]
                      - columnheader "Floor area" [ref=e379]
                      - columnheader "Built" [ref=e380]
                      - columnheader "Per sq ft" [ref=e381]
                  - rowgroup [ref=e382]:
                    - row [ref=e383]:
                      - rowheader "28 Blaine St, Allston" [ref=e384]
                      - cell "$568,300" [ref=e385]
                      - cell "1,458 sq ft" [ref=e386]
                      - cell "1915" [ref=e387]
                      - cell "$389.78" [ref=e388]
                    - row [ref=e389]:
                      - rowheader "6 Everett Sq, Allston" [ref=e390]
                      - cell "$600,700" [ref=e391]
                      - cell "1,507 sq ft" [ref=e392]
                      - cell "1900" [ref=e393]
                      - cell "$398.61" [ref=e394]
                    - row [ref=e395]:
                      - rowheader "4 Everett Sq, Allston" [ref=e396]
                      - cell "$655,800" [ref=e397]
                      - cell "1,642 sq ft" [ref=e398]
                      - cell "1910" [ref=e399]
                      - cell "$399.39" [ref=e400]
                    - row [ref=e401]:
                      - rowheader "3 Everett Sq, Allston" [ref=e402]
                      - cell "$671,400" [ref=e403]
                      - cell "1,642 sq ft" [ref=e404]
                      - cell "1900" [ref=e405]
                      - cell "$408.89" [ref=e406]
                    - row [ref=e407]:
                      - rowheader "45 Hano St, Allston" [ref=e408]
                      - cell "$562,800" [ref=e409]
                      - cell "1,368 sq ft" [ref=e410]
                      - cell "1913" [ref=e411]
                      - cell "$411.40" [ref=e412]
                    - row [ref=e413]:
                      - rowheader "8 Everett Sq, Allston" [ref=e414]
                      - cell "$659,500" [ref=e415]
                      - cell "1,590 sq ft" [ref=e416]
                      - cell "1900" [ref=e417]
                      - cell "$414.78" [ref=e418]
                    - row [ref=e419]:
                      - rowheader "7 Everett Sq, Allston" [ref=e420]
                      - cell "$684,400" [ref=e421]
                      - cell "1,590 sq ft" [ref=e422]
                      - cell "1900" [ref=e423]
                      - cell "$430.44" [ref=e424]
                    - row [ref=e425]:
                      - rowheader "58 Ashford St, Allston" [ref=e426]
                      - cell "$732,000" [ref=e427]
                      - cell "1,692 sq ft" [ref=e428]
                      - cell "1920" [ref=e429]
                      - cell "$432.62" [ref=e430]
                    - row [ref=e431]:
                      - rowheader "3 Westford St, Allston — your property" [ref=e432]
                      - cell "$902,600" [ref=e433]
                      - cell "1,410 sq ft" [ref=e434]
                      - cell "1911" [ref=e435]
                      - cell "$640.14" [ref=e436]
              - button "Show all 64 comparable properties" [ref=e437] [cursor=pointer]
      - region "Exemptions you may be owed" [ref=e439]:
        - generic [ref=e440]:
          - generic [aria-hidden] [ref=e441]: "05"
          - heading "Exemptions you may be owed" [level=2] [ref=e442]
        - paragraph [ref=e443]: These are separate from an abatement, with their own deadline and their own form. Applying for one does not affect the other, and for many households the exemption is worth more.
        - generic [ref=e445]:
          - generic [ref=e446]:
            - paragraph [ref=e447]: "Exemption deadline: Thursday, April 1, 2027"
            - paragraph [ref=e449]: This is a different date from the abatement deadline. Confirm it against the city's own page before you rely on it, and note that the application only opens once the third-quarter tax bills are issued in late December.
          - list [ref=e450]:
            - listitem [ref=e451]:
              - paragraph [ref=e452]:
                - generic [ref=e453]: Residential exemption
                - generic [ref=e454]: Already applied
              - paragraph [ref=e455]: Owners who live in the property as their main home.
              - paragraph [ref=e456]: The record shows this is already applied to your property, so the saving is in your bill. Check it is still there each year.
            - listitem [ref=e457]:
              - paragraph [ref=e458]:
                - generic [ref=e459]: Elderly exemption (Clause 41C)
                - generic [ref=e460]: Check if you qualify
              - paragraph [ref=e461]: Older owners who meet the city’s age, income and asset limits.
              - paragraph [ref=e462]: Eligibility turns on rules the city sets and reviews each year, so check the current ones before you apply. These are separate from an abatement and do not affect it.
            - listitem [ref=e463]:
              - paragraph [ref=e464]:
                - generic [ref=e465]: Clause 17D
                - generic [ref=e466]: Check if you qualify
              - paragraph [ref=e467]: Older owners, surviving spouses and surviving minor children, with an asset limit but no income limit.
              - paragraph [ref=e468]: Eligibility turns on rules the city sets and reviews each year, so check the current ones before you apply. These are separate from an abatement and do not affect it.
            - listitem [ref=e469]:
              - paragraph [ref=e470]:
                - generic [ref=e471]: Veteran exemption
                - generic [ref=e472]: Check if you qualify
              - paragraph [ref=e473]: Veterans with a qualifying service-connected disability, and some surviving family.
              - paragraph [ref=e474]: Eligibility turns on rules the city sets and reviews each year, so check the current ones before you apply. These are separate from an abatement and do not affect it.
            - listitem [ref=e475]:
              - paragraph [ref=e476]:
                - generic [ref=e477]: Blind exemption (Clause 37A)
                - generic [ref=e478]: Check if you qualify
              - paragraph [ref=e479]: Owners registered as legally blind with the Massachusetts Commission for the Blind.
              - paragraph [ref=e480]: Eligibility turns on rules the city sets and reviews each year, so check the current ones before you apply. These are separate from an abatement and do not affect it.
            - listitem [ref=e481]:
              - paragraph [ref=e482]:
                - generic [ref=e483]: Hardship exemption
                - generic [ref=e484]: Check if you qualify
              - paragraph [ref=e485]: Owners in financial hardship through age, infirmity or poverty.
              - paragraph [ref=e486]: Eligibility turns on rules the city sets and reviews each year, so check the current ones before you apply. These are separate from an abatement and do not affect it.
            - listitem [ref=e487]:
              - paragraph [ref=e488]:
                - generic [ref=e489]: Senior work-off
                - generic [ref=e490]: Check if you qualify
              - paragraph [ref=e491]: Older owners who can work off part of the bill through volunteering for the city.
              - paragraph [ref=e492]: Eligibility turns on rules the city sets and reviews each year, so check the current ones before you apply. These are separate from an abatement and do not affect it.
          - generic [ref=e493]:
            - link "Exemptions at the City of Boston (opens in a new tab)" [ref=e495] [cursor=pointer]:
              - /url: https://www.boston.gov/departments/assessing/residential-exemption
              - text: Exemptions at the City of Boston
              - generic [ref=e499]: (opens in a new tab)
            - paragraph [ref=e500]: "Eligibility rules, income limits and asset limits are set by the city and reviewed each year, so this page does not state them. The Taxpayer Referral and Assistance Center will tell you which you qualify for: 617-635-4287."
      - region "Your filing deadline" [ref=e502]:
        - generic [ref=e503]:
          - generic [aria-hidden] [ref=e504]: "06"
          - heading "Your filing deadline" [level=2] [ref=e505]
        - paragraph [ref=e506]: "An abatement application is due on the due date of your first actual tax bill — in Boston, typically February 1. There is no extension and no late filing: missing it forfeits your right to appeal for that year."
        - generic [ref=e507]:
          - generic [ref=e508]:
            - paragraph [ref=e509]: File on or before
            - paragraph [ref=e510]: Monday, February 1, 2027, 5:00 pm
            - generic [aria-hidden] [ref=e511]:
              - generic [ref=e512]:
                - paragraph [ref=e513]: "59"
                - paragraph [ref=e514]: Days
              - generic [ref=e515]:
                - paragraph [ref=e516]: "15"
                - paragraph [ref=e517]: Hrs
              - generic [ref=e518]:
                - paragraph [ref=e519]: "42"
                - paragraph [ref=e520]: Min
              - generic [ref=e521]:
                - paragraph [ref=e522]: "55"
                - paragraph [ref=e523]: Sec
            - status [ref=e524]: You have about 59 days left to file for fiscal year 2027.
            - paragraph [ref=e525]: Times are Boston time, wherever you are reading this. The 5:00 pm cut-off is the one the city has used at City Hall — confirm the exact date and time printed on your own bill, because that is what governs, not this page.
          - generic [ref=e526]:
            - paragraph [ref=e527]: Pay the bill as billed, on time
            - paragraph [ref=e529]: You must pay your tax as assessed to keep your right to appeal. Applying for an abatement does not pause the bill, and paying it does not weaken your application.
          - heading "What happens after you file" [level=3] [ref=e530]
          - paragraph [ref=e531]: Every date below is counted from the day you actually file, not from February 1. File two weeks early and they all move two weeks earlier with you.
          - list [ref=e532]:
            - listitem [ref=e533]:
              - paragraph [ref=e535]: Step 1 · by Monday, February 1, 2027
              - paragraph [ref=e536]: File with the Board of Assessors
              - generic [ref=e537]: State Tax Form 128 goes to your local Board of Assessors — not to a court, and not to the state. Good evidence is 3–5 comparable sales from the last 6–12 months, as close as possible to the January 1 valuation date.
            - listitem [ref=e538]:
              - paragraph [ref=e540]: Step 2 · three months after you file
              - paragraph [ref=e541]: The assessors have 3 months to act
              - generic [ref=e542]:
                - text: They may grant it, deny it, or do nothing. If they do not act within three months of your filing, the application is
                - strong [ref=e543]: “deemed denied”
                - text: — which is itself a decision you can appeal.
            - listitem [ref=e544]:
              - paragraph [ref=e546]: Step 3 · three months after that
              - paragraph [ref=e547]: Petition the Appellate Tax Board
              - generic [ref=e548]: "After a denial, actual or deemed, you have three months to petition the Board. This limit is jurisdictional: a late petition is dismissed whatever its merits. The entry fee is set by your assessed value — for this property, $100. (Assessed value over $100,000 and under $1,000,000. The widely quoted $65 is not a taxpayer fee: it is what a municipality pays to move an appeal to the formal procedure.)"
            - listitem [ref=e549]:
              - paragraph [ref=e551]: Step 4 · throughout
              - paragraph [ref=e552]: A person reviews your work
              - generic [ref=e553]: A navigator or clinic checks the application before it is filed, and complex cases are escalated to an attorney. You make and sign every decision. Step 07 prepares the referral.
          - generic [ref=e554]:
            - paragraph [ref=e555]: Once you have filed, tell step 08
            - paragraph [ref=e557]: Enter the date you filed and this page will work out your deemed-denial date and your appeal deadline from it, and put all three in your calendar.
          - generic [ref=e558]:
            - generic [ref=e559]:
              - button "Add to calendar (.ics)" [ref=e560] [cursor=pointer]
              - generic [ref=e564]:
                - button "Copy your dates" [ref=e565] [cursor=pointer]
                - status
            - status [ref=e569]
            - paragraph [ref=e570]: The calendar file is built in your browser — nothing is uploaded, and this page keeps no record of you.
      - region "Prepare your application" [ref=e572]:
        - generic [ref=e573]:
          - generic [aria-hidden] [ref=e574]: "07"
          - heading "Prepare your application" [level=2] [ref=e575]
        - paragraph [ref=e576]: You file this yourself, on your own signature. This page fills the official form from the figures above, builds the evidence to go behind it, and hands the case to a person to check first.
        - generic [ref=e577]:
          - heading "The official pages" [level=3] [ref=e578]
          - list [ref=e579]:
            - listitem [ref=e580]:
              - link "State Tax Form 128 (opens in a new tab)" [ref=e581] [cursor=pointer]:
                - /url: https://www.mass.gov/lists/property-tax-forms-and-guides
                - text: State Tax Form 128
                - generic [ref=e585]: (opens in a new tab)
              - paragraph [ref=e586]: The official abatement application, on the state’s own page.
            - listitem [ref=e587]:
              - link "Boston Assessing Department (opens in a new tab)" [ref=e588] [cursor=pointer]:
                - /url: https://www.boston.gov/node/15952506
                - text: Boston Assessing Department
                - generic [ref=e592]: (opens in a new tab)
              - paragraph [ref=e593]: Your Board of Assessors — where the application is filed, and who decides it.
            - listitem [ref=e594]:
              - link "How an abatement works (opens in a new tab)" [ref=e595] [cursor=pointer]:
                - /url: https://www.sec.state.ma.us/divisions/cis/tax/property-abatement.htm
                - text: How an abatement works
                - generic [ref=e599]: (opens in a new tab)
              - paragraph [ref=e600]: The Secretary of the Commonwealth’s plain-language guide to the process.
            - listitem [ref=e601]:
              - link "Appellate Tax Board (opens in a new tab)" [ref=e602] [cursor=pointer]:
                - /url: https://www.mass.gov/orgs/appellate-tax-board
                - text: Appellate Tax Board
                - generic [ref=e606]: (opens in a new tab)
              - paragraph [ref=e607]: Where an appeal goes if the assessors deny your application, or never answer it.
          - generic [ref=e608]:
            - heading "Your details" [level=3] [ref=e609]
            - paragraph [ref=e610]: These go on the form. They stay in your browser, and the page keeps no record of them once you close the tab.
            - generic [ref=e611]:
              - generic [ref=e612]:
                - generic [ref=e613]: Your name, as on the bill
                - textbox "Your name, as on the bill" [ref=e614]
              - generic [ref=e615]:
                - generic [ref=e616]: Telephone
                - textbox "Telephone" [ref=e617]
              - generic [ref=e618]:
                - generic [ref=e619]: Your opinion of value
                - textbox "Your opinion of value" [ref=e620]:
                  - /placeholder: 879,448
                - paragraph [ref=e621]: The comparison above points to about $879,448, but this figure is yours to set.
          - generic [ref=e622]:
            - heading "Your documents" [level=3] [ref=e623]
            - paragraph [ref=e624]: "Both are built in your browser from what is on this page. Read every line before you sign: this is prepared text, not advice, and anything that is not true of your property should be changed."
            - generic [ref=e625]:
              - button "Download Form 128, filled in" [ref=e626] [cursor=pointer]
              - button "Download the evidence packet" [ref=e627] [cursor=pointer]
            - status [ref=e628]
            - paragraph [ref=e629]: The form is left editable, and the signature and date are left blank. Only you can sign it.
          - generic [ref=e630]:
            - heading "Your statement of case" [level=3] [ref=e631]
            - paragraph [ref=e632]: This is what goes in the “reason for the application” section, and it is already inside the two documents above.
            - generic [ref=e634]:
              - button "Copy the statement" [ref=e635] [cursor=pointer]
              - status
            - region "Draft statement of case" [ref=e639]:
              - generic [ref=e640]: "APPLICATION FOR ABATEMENT — SUPPORTING STATEMENT Property: 3 Westford St, Allston Parcel ID: 2201050000 Fiscal year: 2026 Assessed value under appeal: $902,600 Assessment date: January 1, 2025 Filing deadline: Monday, February 1, 2027 GROUND: Overvaluation I believe my property at 3 Westford St, Allston is assessed above its fair cash value as of January 1, 2025. COMPARABLE SALES I identified 3 comparable sales of similar properties, each of the same property type, within 25% of my floor area and within 15 years of my year built, sold within 36 months before the assessment date. 31 Bradbury St, Allston Sold June 7, 2024 for $732,000, 1,248 sq ft, built 1910 Time to January 1: +$46,405 (mine valuation date, theirs 7 months earlier) Floor area, at this sale’s price per square foot: +$101,043 (mine 1,410 sq ft, theirs 1,248 sq ft) Adjusted to my property: $879,448 42 Saunders St, Allston Sold December 15, 2023 for $850,000, 1,675 sq ft, built 1900 Time to January 1: +$101,860 (mine valuation date, theirs 13 months earlier) Floor area, at this sale’s price per square foot: −$150,593 (mine 1,410 sq ft, theirs 1,675 sq ft) Adjusted to my property: $801,268 26 Windom St, Allston Sold December 29, 2022 for $601,000, 1,178 sq ft, built 1900 Time to January 1: +$145,580 (mine valuation date, theirs 24 months earlier) Floor area, at this sale’s price per square foot: +$147,034 (mine 1,410 sq ft, theirs 1,178 sq ft) Adjusted to my property: $893,614 THE VALUE THESE SALES INDICATE Adjusted, these sales indicate a value of about $879,448, in a range of $840,358 to $886,531. My property is assessed at $902,600. That is $16,069 above the top of the range the comparable sales support. At my current tax rate that difference is roughly $199 of property tax a year. REQUEST I respectfully request that the assessed value be abated to $879,448, or to such value as the Board of Assessors determines reflects fair cash value as of January 1, 2025. SUPPORTING: COMPARISON WITH SIMILAR ASSESSMENTS My property is assessed at $640.14 per square foot. The median for 64 comparable properties of the same type nearby is $546.12, in a range of $490.02 to $621.13. I offer this as supporting context for the valuation above rather than as a separate ground. These figures come from public assessment records for fiscal year 2026. I am paying my tax bill as assessed while this application is pending. Signature: _______________________________ Date: ______________"
          - generic [ref=e641]:
            - heading "Have a person check it" [level=3] [ref=e642]
            - generic [ref=e643]:
              - paragraph [ref=e644]: What a reviewer catches that a calculation cannot
              - paragraph [ref=e646]: Who actually owns the property and in what form, whether the tax has been paid as billed, the condition of the building, an exemption nobody claimed, and whether a second ground is worth raising. A navigator or legal-aid clinic should read this before you file, and complex cases should go to an attorney. This tool prepares documents; it does not represent you and it files nothing.
            - generic [ref=e647]:
              - generic [ref=e648]:
                - button "Copy the reviewer summary" [ref=e649] [cursor=pointer]
                - status
              - generic [ref=e653]:
                - button "Copy a review link" [ref=e654] [cursor=pointer]
                - status
            - paragraph [ref=e658]: No partner clinic is configured in this build, so the summary is yours to send. A review link opens the case in a reviewer’s browser without anything being stored anywhere.
          - generic [ref=e659]:
            - heading "Before you send it" [level=3] [ref=e660]
            - list [ref=e661]:
              - listitem [ref=e662]:
                - generic [ref=e665]: Attach 3–5 comparable sales from the last 6–12 months, as close as possible to the January 1 valuation date.
              - listitem [ref=e666]:
                - generic [ref=e669]: Check the floor area, year built and room counts on your record. If any is wrong, say so — that is a ground of its own.
              - listitem [ref=e670]:
                - generic [ref=e673]: Photograph anything a buyer would hold against the property, and attach it.
              - listitem [ref=e674]:
                - generic [ref=e677]: Sign and date the form. Only you can do this.
              - listitem [ref=e678]:
                - generic [ref=e681]: Pay your tax bill as billed, on time, even while the application is pending.
              - listitem [ref=e682]:
                - generic [ref=e685]: Take or post it to Room 301, Boston City Hall, 1 City Hall Square, Boston, MA 02201.
      - region "Track your case" [ref=e687]:
        - generic [ref=e688]:
          - generic [aria-hidden] [ref=e689]: "08"
          - heading "Track your case" [level=2] [ref=e690]
        - paragraph [ref=e691]: Once you have filed, the dates that matter are counted from the day you filed. Tell this page that date and it will work out the two that follow — both of which end your appeal if you miss them.
        - generic [ref=e693]:
          - paragraph [ref=e694]:
            - generic [ref=e695]: Not filed yet
            - generic [ref=e696]: 59 days to Monday, February 1, 2027
          - paragraph [ref=e697]: File your application by 2/1, 5:00 pm. Everything after this date is counted from the day you actually file.
          - generic [ref=e698]:
            - generic [ref=e699]:
              - generic [ref=e700]: The date you filed
              - textbox "The date you filed" [ref=e701]
            - generic [ref=e702]:
              - generic [ref=e703]: The date a decision arrived, if one has
              - textbox "The date a decision arrived, if one has" [ref=e704]
      - paragraph [ref=e705]:
        - text: Everything above works on its own. A guided, question-by-question mode is being planned; it is not available yet.
        - link "Read about assisted mode" [ref=e706] [cursor=pointer]:
          - /url: "#assist"
        - text: .
      - complementary "Legal disclaimer" [ref=e707]:
        - paragraph [ref=e708]:
          - generic [ref=e711]:
            - strong [ref=e712]: This is legal information, not legal advice.
            - text: Donna helps you understand your assessment and prepare your own application. It does not represent you, and its estimates do not predict what the assessors will decide. Have a navigator, clinic, or attorney review your application before you file — and
            - strong [ref=e713]: you must still pay your tax bill as billed to keep your right to appeal.
  - contentinfo [ref=e714]:
    - generic [ref=e715]:
      - paragraph [ref=e716]: Donna is a free, non-commercial tool for Suffolk County, Massachusetts homeowners. It keeps no account and stores nothing about you.
      - paragraph [ref=e717]: Assessment figures come from public records published by the City of Boston. Always confirm the numbers and dates against your own tax bill.
```

# Test source

```ts
  148 |     await expect(page.getByRole('button', { name: 'Cancel this check' })).toHaveCount(0)
  149 |     await expect.poll(() => sent.map((b) => (b as { type: string }).type)).toContain('cancel-investigation')
  150 |   })
  151 | })
  152 | 
  153 | test.describe('error recovery', () => {
  154 |   const STOPS: [Parameters<typeof useScenario>[1], RegExp][] = [
  155 |     ['tool-failure', /^Stopped: the check could not finish\./],
  156 |     ['server-error', /^Stopped: The assisted service reported a problem\. You can try again\./],
  157 |     ['malformed', /^Stopped: Donna received a reply it could not trust, so it stopped\. Nothing from that reply is shown\./],
  158 |     ['version-mismatch', /^Stopped: The assisted service replied in a format this version of Donna does not understand/],
  159 |     ['sequence-gap', /^Stopped: Donna lost track of the replies, so it stopped rather than show them out of order\./],
  160 |     ['oversized', /^Stopped: Donna received a reply that was too large to trust, so it stopped\./],
  161 |   ]
  162 |   for (const [scenario, message] of STOPS) {
  163 |     test(`${scenario}: the check stops with a plain message, and a new check can be started`, async ({ page }) => {
  164 |       const errors = collectErrors(page)
  165 |       await useScenario(page, scenario)
  166 |       await openAssist(page)
  167 |       await startCheck(page)
  168 |       await expect(status(page)).toHaveText(message)
  169 |       await expect(page.getByRole('button', { name: 'Start the check' })).toBeEnabled()
  170 |       // Recovery: the same page can run a fresh check.
  171 |       await page.unroute('**/api/agent**')
  172 |       await useScenario(page, 'not-found')
  173 |       await page.getByRole('button', { name: 'Start the check' }).click()
  174 |       await expect(status(page)).toContainText('Finished:')
  175 |       expect(errors.filter((e) => !/Failed to load resource/.test(e))).toEqual([])
  176 |     })
  177 |   }
  178 | 
  179 |   test('a backend that cannot be reached stops the check; the step-by-step tool still works', async ({ page }) => {
  180 |     await page.route('**/api/agent**', (route) => route.abort('connectionrefused'))
  181 |     await openAssist(page)
  182 |     await startCheck(page)
  183 |     await expect(status(page)).toHaveText(/^Stopped:/)
  184 |     await page.getByRole('link', { name: 'Go to the step-by-step tool' }).click()
  185 |     await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  186 |     await expect(page).not.toHaveURL(/#\/?assist/)
  187 |   })
  188 | 
  189 |   test('a backend that goes silent stops after the inactivity timeout', async ({ page }) => {
  190 |     test.slow() // the transport's default inactivity timeout is 30 s
  191 |     await useScenario(page, 'hang')
  192 |     await openAssist(page)
  193 |     await startCheck(page)
  194 |     await expect(status(page)).toHaveText(/^Stopped:/, { timeout: 45_000 })
  195 |   })
  196 | })
  197 | 
  198 | test.describe('navigation and structure', () => {
  199 |   test('assisted mode is reached from the manual tool, and leads back to it', async ({ page }) => {
  200 |     await page.goto('./')
  201 |     await page.getByRole('link', { name: 'Read about assisted mode' }).click()
  202 |     await expect(page).toHaveURL(/#\/?assist/)
  203 |     await expect(page.getByRole('heading', { level: 1, name: 'Assisted mode' })).toBeVisible()
  204 |     await page.getByRole('link', { name: 'Go to the step-by-step tool' }).click()
  205 |     await expect(page).not.toHaveURL(/#\/?assist/)
  206 |   })
  207 | 
  208 |   test('one h1 and no skipped heading levels', async ({ page }) => {
  209 |     await openAssist(page)
  210 |     await expect(page.locator('h1')).toHaveCount(1)
  211 |     const levels = await page.locator('h1, h2, h3, h4').evaluateAll((hs) => hs.map((h) => Number(h.tagName[1])))
  212 |     levels.forEach((l, i) => i > 0 && expect(l - levels[i - 1]).toBeLessThanOrEqual(1))
  213 |   })
  214 | 
  215 |   test('the skip link is the first tab stop', async ({ page }) => {
  216 |     await openAssist(page)
  217 |     const firstStop = await page.evaluate(
  218 |       () =>
  219 |         [...document.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, [tabindex]')]
  220 |           .find((e) => e.tabIndex >= 0)
  221 |           ?.textContent?.trim(),
  222 |     )
  223 |     expect(firstStop).toBe('Skip to content')
  224 |   })
  225 | 
  226 |   /**
  227 |    * Known defect D-07-2 (pre-existing on main, App.tsx + lib/router.ts): the skip link's href "#main" is read by the
  228 |    * hash router as an unknown route, so on Assisted mode (and About, Review) it opens the step-by-step tool instead
  229 |    * of skipping to the content. Marked as an expected failure: it turns red when the defect is fixed, and the marker
  230 |    * is then removed.
  231 |    */
  232 |   test('activating the skip link keeps you on Assisted mode', async ({ page }) => {
  233 |     test.fail(true, 'known defect D-07-2: the skip link navigates to the step-by-step tool')
  234 |     await openAssist(page)
  235 |     await page.getByRole('link', { name: 'Skip to content' }).focus()
  236 |     // Wait until the app has reacted (a hashchange plus two frames to render), or 1 s if nothing happens. Without
  237 |     // this, a retrying assertion can pass on the old page before the router has run.
  238 |     const settled = page.evaluate(
  239 |       () =>
  240 |         new Promise<void>((resolve) => {
  241 |           const done = () => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
  242 |           window.addEventListener('hashchange', done, { once: true })
  243 |           setTimeout(resolve, 1000)
  244 |         }),
  245 |     )
  246 |     await page.keyboard.press('Enter')
  247 |     await settled
> 248 |     expect(await page.locator('main h1').textContent()).toBe('Assisted mode') // read once, after settling
      |                                                         ^ Error: expect(received).toBe(expected) // Object.is equality
  249 |   })
  250 | 
  251 |   test('the idle and finished pages pass WCAG 2.1 AA checks', async ({ page }) => {
  252 |     await useScenario(page, 'above-range')
  253 |     await openAssist(page)
  254 |     expect(await axeViolations(page)).toEqual([]) // idle: no transcript yet, so no known defect either
  255 |     await startCheck(page)
  256 |     await expect(status(page)).toContainText('Finished:')
  257 |     await expectOnlyKnownViolations(page, true)
  258 |   })
  259 | })
  260 | 
  261 | test.describe('waiting for features that do not exist yet', () => {
  262 |   test.fixme('B-06: the same flows against the live backend (A-06/A-07) instead of the mock', () => {})
  263 |   test.fixme('dossier: the evidence packet once it is rendered (not built yet)', () => {})
  264 |   test.fixme('consent: the consent step before personal details are sent (not built yet)', () => {})
  265 |   test.fixme('clear session: removing the case from the browser (not built yet in assisted mode)', () => {})
  266 | })
  267 | 
```