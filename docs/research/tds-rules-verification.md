# TDS rules verification — NetGross (Tax Year 2026-27, Income-tax Act, 2025)

**Prepared:** 18 December 2026
**Scope:** Resident, non-salary TDS deducted by a B2B payer under s.393(1) of the Income-tax Act, 2025 (Act 30 of 2025, as amended by the Finance Act, 2026), for payment codes **1006, 1008, 1009, 1023, 1024, 1026, 1027, 1028, 1031 and 1035**. Interest/penalty for late deposit is out of scope.
**Source rule used below:** official Income Tax Department / CBDT / India Code material first; CA-firm and TDS-software commentary only as secondary corroboration or where an official page could not be opened directly. All URLs were consulted on 18 Dec 2026. "Confidence" is stated separately for each answer; where sources conflict or I could not confirm a point, it is flagged.

---

## A. Facts the software should encode (summary table)

All rates are for **resident payees with a valid, operative PAN**. Tax is deductible at the **earlier of credit to the payee's account (including a suspense account, s.393(11)) or payment**, whichever is earlier (s.393(1)(c)). The Finance Act, 2026 did not change these rates or thresholds; the official s.393 text and TY 2026-27 rate charts reflect the amended text.

| Code | Nature of payment (person required to deduct) | Old s. (1961) | New reference — s.393(1) Table | Rate | Threshold | Aggregate semantics (whole amount vs excess only) | GST excluded if shown separately? |
|---|---|---|---|---|---|---|
| **1006** | Commission or brokerage, other than insurance commission (payer: **specified person**) | 194H | Sl. No. **1(ii)** | **2%** | **₹20,000** | Aggregate per payee per tax year. Once aggregate exceeds ₹20,000, TDS on the **entire aggregate**, including earlier sums. | **Yes**, if GST separately indicated (Circular 23/2017) |
| **1008** | Rent — plant, machinery or equipment (payer: **specified person**) | 194I(a) | Sl. No. **2(ii).D(a)** | **2%** | **₹50,000 per month or part of a month** | Month-wise, not annual. If rent for a month exceeds ₹50,000, TDS on the **entire rent for that month**. | **Yes**, if GST separately indicated (Circular 23/2017) |
| **1009** | Rent — land, building (incl. factory building), land appurtenant, furniture, fittings (payer: **specified person**) | 194I(b) | Sl. No. **2(ii).D(b)** | **10%** | **₹50,000 per month or part of a month** | Month-wise, not annual. If rent for a month exceeds ₹50,000, TDS on the **entire rent for that month**. | **Yes**, if GST separately indicated (Circular 23/2017) |
| **1023** | Any sum for carrying out work (incl. supply of labour) under a contract — contractor is **individual or HUF** (payer: **designated person**) | 194C | Sl. No. **6(i).D(a)** | **1%** | **(a)** ₹30,000 for any single sum; **and (b)** ₹1,00,000 aggregate of such sums per tax year | A single sum over ₹30,000 → TDS on that sum. Once aggregate per contractor per tax year exceeds ₹1,00,000 → TDS on the **entire aggregate, including earlier sums** ("catch-up"), not only the excess. | **Yes**, if GST separately indicated (Circular 23/2017) |
| **1024** | Same as 1023 — contractor is a person **other than individual/HUF** (payer: **designated person**) | 194C | Sl. No. **6(i).D(b)** | **2%** | Same: ₹30,000 single sum; ₹1,00,000 aggregate | Same as 1023: whole aggregate once aggregate exceeds ₹1,00,000. | **Yes**, if GST separately indicated (Circular 23/2017) |
| **1026** | Fees for technical services (not professional services); royalty for sale/distribution/exhibition of cinematographic films; payee engaged only in call-centre business (payer: **specified person**) | 194J(a) | Sl. No. **6(iii).D(a)** | **2%** | **₹50,000** aggregate per payee per tax year for the category | Once the aggregate for the category exceeds ₹50,000, TDS on the **entire aggregate, including earlier sums**. Threshold is per category (FTS / professional fees / royalty / s.26(2)(h)); director fees have **Nil** threshold. | **Yes**, if GST separately indicated (Circular 23/2017) |
| **1027** | Fees for professional services; royalty (other than film royalty); sums referred to in s.26(2)(h) (payer: **specified person**) | 194J(b) | Sl. No. **6(iii).D(b)** | **10%** | **₹50,000** aggregate per payee per tax year for the category | Once the aggregate for the category exceeds ₹50,000, TDS on the **entire aggregate, including earlier sums**. | **Yes**, if GST separately indicated (Circular 23/2017) |
| **1028** | Remuneration, fees or commission, by whatever name called, to a **director of a company**, other than sums taxable as salary under s.392 (payer: **specified person**) | 194J | Sl. No. **6(iii).D(b)** | **10%** | **Nil** | No threshold. TDS from the **first rupee**; not pooled with 1026/1027 for the threshold. | **Yes**, if GST separately indicated (Circular 23/2017) |
| **1031** | Purchase of goods (payer: **buyer** — business turnover > ₹10 crore in the tax year immediately preceding the tax year of purchase; s.402(6)) | 194Q | Sl. No. **8(ii)** read with **Note 1** | **0.1%** | Purchase value > **₹50 lakh per seller per tax year** | TDS only on the **sum exceeding ₹50 lakh** (Note 1(b)), not the whole aggregate. No TDS where tax is deductible or collectible on the transaction under any other provision (Note 1(a)). | **Yes, on credit basis only**, if GST separately indicated in contract/invoice; if TDS is on payment because payment precedes credit, TDS on the **whole amount** (Circular 13/2021, para 4.3.2) |
| **1035** | Sale of goods or provision of services by an e-commerce participant, facilitated by an **e-commerce operator** through its digital/electronic platform (payer: e-commerce operator; includes direct purchaser payments to the participant, Note 3(b)) | 194-O (194O) | Sl. No. **8(v)** read with **Note 3**; no-deduction in **s.393(4) Table Sl. No. 11** | **0.1%** of **gross amount** of sale/services | **Nil** in the Table. Exemption for a resident **individual/HUF participant** who has furnished **PAN or Aadhaar**, where gross sales/services through that operator in the tax year **do not exceed ₹5,00,000** | Exemption is all-or-nothing: once gross exceeds ₹5,00,000, 0.1% on the **entire gross amount** (including the first ₹5 lakh). Companies/firms/LLPs: TDS from the first rupee. Sl. No. 8(v) takes precedence over other TDS rows (Note 3). | **Not specifically confirmed** — no 1035-specific GST circular located; treat as open (see §2 and Open Questions) |

**Notes for the table**
- **Payer classes:** "designated person" for 1023/1024 and "specified person" for 1006/1008/1009/1026/1027/1028 are defined in s.402 (in broad terms, companies, firms, co-operative societies, authorities, trusts, etc., and individuals/HUFs above the turnover limits in the s.402 definitions). For 1031 the special "buyer" test in s.402(6) applies (business turnover > ₹10 crore in the preceding tax year; notified exclusions).
- **Source for the table:** official s.393 text (as amended by Finance Act, 2026) and TDS Rates page; Form 140 FAQ and Form 140 Note 15; section 402(6); for whole-aggregate reading, s.393(1)(a) itself and CBDT/CA commentary cited in §1.
- **Lowest-risk implementation rule:** do not deduct on "excess over threshold" for 1006/1008/1009/1023/1024/1026/1027 — the threshold is a trigger, and TDS applies on the **entire** sum/aggregate once crossed. Only **1031** is computed on the excess over ₹50 lakh. For **1035**, the ₹5 lakh relief is an exemption from deduction, not a slab.
- **No PAN / inoperative PAN:** override the table rates with s.397(2)(b)(i) — **20%** (or the table rate or rates in force, whichever is higher) for 1006/1008/1009/1023/1024/1026/1027/1028, and **5%** (or the table rate or rates in force, whichever is higher) for 1031 and 1035. See §3.

---

## 1. Rates + thresholds for 1006, 1008, 1009, 1023, 1024, 1026, 1027, 1028, 1031, 1035; threshold aggregate semantics

### Answer

**Rates and thresholds (TY 2026-27, resident payees with valid PAN):**

| Code | Rate | Threshold | Statutory reference |
|---|---|---|---|
| 1006 | 2% | ₹20,000 | s.393(1), Table Sl. No. 1(ii) |
| 1008 | 2% | ₹50,000 per month or part of month | Sl. No. 2(ii).D(a) |
| 1009 | 10% | ₹50,000 per month or part of month | Sl. No. 2(ii).D(b) |
| 1023 | 1% | ₹30,000 per sum; ₹1,00,000 aggregate | Sl. No. 6(i).D(a) |
| 1024 | 2% | ₹30,000 per sum; ₹1,00,000 aggregate | Sl. No. 6(i).D(b) |
| 1026 | 2% | ₹50,000 (aggregate, category-wise) | Sl. No. 6(iii).D(a) |
| 1027 | 10% | ₹50,000 (aggregate, category-wise) | Sl. No. 6(iii).D(b) |
| 1028 | 10% | Nil | Sl. No. 6(iii).D(b) (director limb; threshold entry (ii) Nil) |
| 1031 | 0.1% | Sum exceeding ₹50 lakh per seller per tax year | Sl. No. 8(ii), Note 1(b) |
| 1035 | 0.1% of gross | Nil; ₹5 lakh exemption for resident individual/HUF participant with PAN/Aadhaar (s.393(4) Table Sl. No. 11) | Sl. No. 8(v), Note 3; s.393(4) Sl. No. 11 |

**Exact statutory charging rule (s.393(1)(a)):**

> "on the **entire amount of such income or sum**, where the amount or aggregate of amounts exceeds the threshold limit specified in column D, **or on sum as per Note 1 for serial number 8(ii)**, as the case may be"

- **Contractors (1023/1024) — single sum ₹30,000:** the Table entry for Sl. No. 6(i) prescribes the threshold "[for (a) and (b)] (a) ₹30,000; for any such sum; and (b) ₹1,00,000 in case of aggregate of such sums." If any single sum paid/credited to the contractor exceeds ₹30,000, TDS applies on that whole sum, even before the ₹1,00,000 aggregate is reached.
- **Contractors (1023/1024) — aggregate ₹1,00,000:** the aggregate is the total of sums credited or paid (or likely to be credited or paid) to that contractor **during the tax year** (the opening words of s.393(1) and the aggregate threshold in Sl. No. 6(i)). Once the aggregate **exceeds ₹1,00,000**, s.393(1)(a) requires TDS on the **entire aggregate, including the earlier sums** on which no TDS was deducted when they were paid/credited. It is not TDS only on the excess over ₹1 lakh.
  - *Worked example:* a company pays a firm-contractor four bills of ₹29,000, ₹29,000, ₹29,000 and ₹20,000 (no single bill > ₹30,000). At the fourth bill the aggregate becomes ₹1,07,000. TDS at 2% = ₹2,140 on ₹1,07,000 (₹580 catch-up on the first three bills + ₹400 on the fourth), recovered from the fourth payment/credit.
  - *Practical consequence:* once the aggregate crosses the limit, the deductor must deposit the "catch-up" tax on earlier sums as well; if earlier sums were already paid net, the shortfall on those sums has to be deposited/reported (the deductor cannot recover it from a payee who has already been paid in full). This is why many payers deduct from the first payment when they expect the annual aggregate to cross ₹1 lakh.
- **Professional/technical fees (1026/1027) — aggregate per year:** "aggregate" is **per payee per tax year**. The Table threshold entry for Sl. No. 6(iii) reads: "(i) for (a), (b), (d) and (e) of Col. B: ₹50,000; (ii) for (c) of Col. B: Nil." Column B clauses are (a) fees for professional services, (b) fees for technical services, (c) director remuneration, (d) royalty, (e) s.26(2)(h) sums. Once the aggregate for a category crosses ₹50,000, TDS applies on the **entire aggregate of that category, including earlier sums**, not only on the amount above ₹50,000.
  - *Worked example:* professional fees of ₹30,000 in June and ₹25,000 in September to the same payee (no other professional fees). At the September credit/payment, aggregate = ₹55,000; TDS at 10% = ₹5,500 on ₹55,000, not ₹2,500 on the excess.
- **Per-category threshold for 1026/1027:** the statute states the ₹50,000 threshold separately "for (a), (b), (d) and (e) of Col. B" and prescribes different rates for different categories (2% for FTS-type items; 10% for professional fees/other royalty/non-compete). The old s.194J, as amended by Finance Act 2025, also set the threshold separately for professional fees, technical services, royalty and s.28(va) sums. CA commentary for FY 2025-26 and TY 2026-27 consistently reads the ₹50,000 limit as **per category, per payee, per year** (e.g., ₹45,000 professional fees + ₹35,000 technical fees to the same payee → no TDS on either). However, no CBDT circular/FAQ or TRACES utility note under the 2025 Act expressly addresses a payee who receives two categories from the same deductor; this is the one part of the aggregate answer I rate **medium** rather than high.
- **1028 (director remuneration, not salary):** threshold is **Nil** ("for (c) of Col. B: Nil"); TDS at 10% from the first rupee. It is not pooled with 1026/1027 for the ₹50,000 threshold. (Official TDS FAQ Q25 confirms 10% and no threshold for director sitting fees/remuneration under s.393(1) Table Sl. No. 6(iii).)
- **1006 (commission/brokerage):** threshold ₹20,000. Because s.393(1)(a) applies the "aggregate of amounts" trigger, the ₹20,000 is a tax-year aggregate per payee; once exceeded, TDS at 2% on the entire aggregate including earlier sums.
- **1008/1009 (rent):** the threshold is **₹50,000 "for a month or part of a month"** — it is tested month-wise, not on an annual aggregate. If rent for a month exceeds ₹50,000, TDS applies on the entire rent for that month. There is no annual aggregation across months.
- **1031 (purchase of goods):** the special rule is in Note 1: "(a) The deduction of tax under serial number 8(ii) shall not apply to a transaction on which tax is deductible or collectible under any of the provisions of the Act. (b) The tax shall be deducted on the sum exceeding fifty lakh rupees." So TDS is **only on the excess over ₹50 lakh** per seller per tax year (not the whole aggregate), and only for a buyer whose business turnover exceeded ₹10 crore in the immediately preceding tax year (s.402(6)). The old CBDT guidelines (Circular 13/2021) had made the same points for 194Q.
- **1035 (e-commerce):** the Table threshold is "Nil", but s.393(4) Table Sl. No. 11 bars deduction where the payee is (a) an individual or HUF, (b) the gross amount of sales/services during the tax year does not exceed ₹5,00,000, and (c) the participant has furnished PAN or Aadhaar to the operator. This is an exemption, not a slab: once gross sales through that operator exceed ₹5 lakh in the tax year, the exemption ceases and s.393(1)(a) applies to the "entire amount of such income or sum" — i.e., 0.1% on the **entire gross amount, including the first ₹5 lakh**. Companies, firms, LLPs and other non-individual/HUF participants get no ₹5 lakh relief and suffer 0.1% from the first rupee. Note 3(a)/(d) gives Sl. No. 8(v) precedence over other TDS rows in the Chapter.

### Sources
- Official — s.393 text (as amended by Finance Act, 2026), including Table Sl. Nos. 1(ii), 2(ii), 6(i), 6(iii), 8(ii)/(v), Notes 1 and 3, and s.393(4) Table Sl. No. 11: <https://www.incometaxindia.gov.in/w/section-393-6> and <https://www.incometaxindia.gov.in/w/section-393-5>; PDF: <https://www.incometaxindia.gov.in/documents/20117/42998/Section-393_2026-05-01_04-55-07_3da0e0_en.pdf/7a95c7b1-1284-3f02-a521-67ab303e97db>
- Official — TDS Rates, TY 2026-27 (as amended by Finance Act, 2026): <https://www.incometaxindia.gov.in/w/tds-rates>
- Official — s.402(6) definition of "buyer" for Sl. No. 8(ii): <https://www.incometaxindia.gov.in/w/section-402-6>
- Official — FAQs on TDS (thresholds, Q2, Q13, Q25; no TDS on e-commerce up to ₹5 lakh with PAN/Aadhaar; no TDS on purchase of goods up to ₹50 lakh): <https://www.incometaxindia.gov.in/documents/d/guest/faqs-on-tax-deducted-source>
- Official — Form 140 FAQ (section codes; due dates): <https://www.incometaxindia.gov.in/documents/d/guest/form-140-faqs>; Form 140: <https://www.incometaxindia.gov.in/documents/d/guest/form-no-140-1>; comprehensive note: <https://www.incometaxindia.gov.in/documents/d/guest/fn-140>; reproduced Form 140 with full Notes 1–15 and code list: <https://taxbadi.com/forms/form-140>
- Official — FAQs on Interplay and Transition, Q6.3 (rates/thresholds retained): <https://www.incometaxindia.gov.in/documents/20117/43120/Updated-FAQs-on-Interplay%26Transitions.pdf/dda21cfd-28be-d931-ad5c-6459ecbd2ea7>
- Official — Circular 13/2021 guidelines under s.194Q: <https://www.incometaxindia.gov.in/documents/d/guest/circular_13_2021-pdf>; TDS on Purchase of Goods page: <https://www.incometaxindia.gov.in/w/tds-on-purchase-of-goods>
- Secondary corroboration — TDSMAN rate chart TY 2026-27: <https://blog.tdsman.com/2026/03/tds-tcs-rate-chart-fy-2026-27>; Pardeep Jha & Associates rate chart: <https://pardeepjha.com/blog/tds-rate-chart-fy-2026-27-section-393-income-tax-act-2025>; Ajay Kumar Vijayvergia & Associates: <https://akvassociates.in/resources/tds-tcs-rate-chart>
- Secondary — whole-aggregate examples: Tax2win s.194C guide: <https://tax2win.in/guide/section-194c-under-income-tax-act>; Finexo s.393 guide: <https://finexo.in/blog/income-tax-act-2025/tds-rates-chart-under-section-393-complete-table-income-tax-act-2025>; Tax Garden 194C/393 guide: <https://taxgarden.in/blog/tds-on-contractor-payments-section-194c-393-guide-india>; Tax Guru s.194J: <https://taxguru.in/income-tax/section-194j-tds-professional-technical-fees.html>
- Secondary — 1035 whole-gross reading: Tax Garden 194-O/393 guide: <https://taxgarden.in/blog/tds-on-e-commerce-payments-section-194o-393-guide-india-fy-2026-27>; Ebizfiling 194-O guide: <https://ebizfiling.com/blog/section-194o-of-income-tax-act/>. Contrary secondary view (TDS only on excess/going forward after ₹5 lakh): ecomca.in: <https://ecomca.in/blog/section-194o-tds-on-e-commerce-sales-at-0-1-percent-explained> — I do **not** follow that view because it conflicts with the "entire amount" wording in s.393(1)(a) and the all-or-nothing exemption in s.393(4) Table Sl. No. 11.

### Confidence
- **High** for rates, thresholds, statutory references, payer conditions and the "entire aggregate once threshold crossed" rule for 1006/1008/1009/1023/1024/1026/1027 and the "only excess over ₹50 lakh" rule for 1031 (direct statutory text + official rate page + multiple consistent sources).
- **Medium** for the "₹50,000 per category separately" reading for 1026/1027 (statutory structure and consistent CA commentary, but no official FAQ/circular under the 2025 Act squarely on mixed categories).
- **Medium-High** for 1035 whole-gross-once-₹5-lakh-exceeded (clear statutory reading; one secondary source disagrees — see Open Questions).

---

## 2. TDS on the GST component — Circular 23/2017 under the 2025 Act; 194Q/1031 equivalent

### Answer

- **No fresh circular, rule or FAQ under the Income-tax Act, 2025 was located that independently restates the GST exclusion for s.393.** Section 393 itself does not mention GST. The exclusion continues to rest on the old CBDT circulars being carried forward by **s.536(2)(j)** of the 2025 Act: circulars/instructions issued under the repealed 1961 Act are deemed made under the corresponding provision of the 2025 Act and continue in force so far as not inconsistent with the 2025 Act. CBDT's transition FAQ Q1.20 confirms this general continuation (its example is a s.194C "work" circular continuing for s.393), and the e-filing Tax Payments FAQ says the rates/thresholds are largely the same and the scheme is a tabular consolidation, not a policy change.
- **Circular No. 23/2017 dated 19 July 2017 (old s.194C/194J etc.):** where, in terms of the agreement or contract between payer and payee, the component of **"GST on services"** in the amount payable to a resident is **indicated separately**, TDS under Chapter XVII-B is to be deducted on the amount paid or payable **without including the GST component**. "GST" for this purpose includes IGST, CGST, SGST and UTGST. If GST is **not** separately indicated (lump-sum/inclusive invoice), the exclusion does not apply and TDS is computed on the gross amount. Under the 2025 Act this is the working basis for 1006, 1008, 1009, 1023, 1024, 1026, 1027 and 1028: exclude GST only if the invoice/contract shows the GST component separately; otherwise deduct on the gross.
- **194Q → 1031:** **Circular No. 13/2021 dated 30 June 2021, para 4.3.2** (guidelines under s.194Q, which continue for s.393(1) Sl. No. 8(ii) via s.536(2)(j)) specifically applies the Circular 23/2017 approach to purchase of goods:
  - where TDS under 194Q/1031 is deducted **at the time of credit** of the amount in the seller's account and, under the agreement/contract, the **GST component is indicated separately**, TDS is on the amount credited **without including GST**;
  - however, if TDS is deducted **on payment basis because payment is earlier than credit**, TDS is on the **whole amount**, because the payment cannot be matched to the future invoice's GST component.
  - The official "TDS on Purchase of Goods" page reproduces this rule: tax is on the amount credited without GST (and other non-GST levies like VAT/sales tax/excise/CST) if the levy component is separately indicated per the agreement/contract, on credit basis; if TDS is on payment basis because payment is earlier than credit, tax is on the whole amount.
- **Practical software rule for 1031:** if the payer records the invoice (credit) before or at payment and the invoice separately shows taxable value and GST, TDS base = taxable value excluding GST, and the ₹50 lakh threshold is monitored on the same basis. If the payer pays an advance before the invoice is booked/credited, TDS on that advance is on the whole amount paid (no GST exclusion).
- **1035 (e-commerce):** Circular 23/2017 speaks of "GST on services" in amounts payable to a resident under Chapter XVII-B; Circular 13/2021 is specific to 194Q. I did **not** find any circular, FAQ or departmental guidance applying either to 194-O/1035, nor any authority deciding whether 1035's "gross amount of such sale or services" is before or after GST. Secondary commentary is mixed/unclear. Treat the GST treatment of 1035 as **not confirmed** and do not hard-code an exclusion for it without advice.

### Sources
- Official — Circular No. 23/2017 dated 19-07-2017: <https://www.incometaxindia.gov.in/w/circular-no.-23/2017-modification-of-circular-no.1-of-2014-in-view-of-substitution-of-service-tax-by-goods-and-services-tax-gst->; full text reproduced at Tax Guru: <https://taxguru.in/income-tax/tds-deductible-gst-component-cbdt.html>
- Official — Circular No. 13/2021 dated 30-06-2021, paras 4.3.1–4.3.2: <https://www.incometaxindia.gov.in/documents/d/guest/circular_13_2021-pdf>; TRACES copy: <https://traces61contents.tdscpc.gov.in/docs/30-Jun-21.pdf>
- Official — TDS on Purchase of Goods (GST adjustment; credit vs payment basis): <https://www.incometaxindia.gov.in/w/tds-on-purchase-of-goods>
- Official — s.536(2)(j): <https://www.incometaxindia.gov.in/w/section-536-2>; CBDT FAQs on Interplay and Transition, Q1.20 (old circulars continue if not inconsistent, s.536(2)(j)): <https://www.incometaxindia.gov.in/documents/20117/43120/Updated-FAQs-on-Interplay%26Transitions.pdf/dda21cfd-28be-d931-ad5c-6459ecbd2ea7>; e-filing Tax Payments FAQ Q3: <https://www.incometax.gov.in/iec/foportal/help/all-topics/e-filing-services/tax-payments-faq>
- Secondary — 2026 commentary treating Circular 23/2017 as continuing via s.536(2)(j): Tax Garden/other CA notes: <https://taxgarden.in/blog/tds-on-contractor-payments-section-194c-393-guide-india>; ClearTax (Circular 23/2017 summary): <https://cleartax.in/s/no-tds-on-gst>; NumberIQ (TDS on GST component): <https://numberiq.in/insights/tds-on-gst-component>

### Confidence
- **High** on what Circular 23/2017 and Circular 13/2021 say, and on the s.536(2)(j) continuation mechanism (official statutory text + official transition FAQ Q1.20).
- **Medium-High** that the GST exclusion is the operative position for TY 2026-27 for 1006/1008/1009/1023/1024/1026/1027/1028 and (on credit basis) 1031 — inferred from the clear savings clause and consistent professional commentary, but **no 2025-Act-specific CBDT circular or TRACES guidance on GST was located**.
- **Low / open** for 1035 (no specific authority found).

---

## 3. Rate when payee has no PAN or PAN is inoperative (old s.206AA)

### Answer

- **New provision: s.397(2) of the Income-tax Act, 2025** (old ss.206AA/206CC). s.397(2)(a) requires every person entitled to receive an amount on which tax is deductible to furnish his **valid Permanent Account Number** to the deductor.
- **Rate on failure to furnish a valid PAN — s.397(2)(b)(i):** tax is deductible at the **higher of**:
  1. the rate specified in the relevant provision of the 2025 Act;
  2. the rate or rates in force; and
  3. **5%** where tax is required to be deducted under **s.393(1) [Table: Sl. No. 8(ii) or 8(v)]** — i.e., **1031 (purchase of goods)** and **1035 (e-commerce)** — **or 20% in any other case**.
- **Applied to the ten codes:**

| Codes | No-PAN / inoperative PAN TDS rate (unless the normal rate or rate in force is higher) |
|---|---|
| 1006, 1008, 1009, 1023, 1024, 1026, 1027, 1028 | **20%** (higher of normal rate, rate in force, 20%) |
| 1031, 1035 | **5%** (higher of 0.1% normal rate, rate in force, 5%) |

- **Inoperative PAN:** where a PAN becomes inoperative because the holder failed to intimate Aadhaar under s.262(6), **Rule 162(3)(c)** of the Income-tax Rules, 2026 provides that tax deductible or collectible at source in the case of such a person "shall be deducted or collected … at higher rate, in accordance with provisions of section 397(2)". So the same 20%/5% floor applies as for a payee who never furnished PAN. (Rule 162(2): PAN becomes operative within 30 days from intimation of Aadhaar after payment of the fee under Rule 158.) The official FAQs on PAN confirm the consequences of an inoperative PAN: no refund, no interest on refund for the inoperative period, and TDS/TCS at higher rate under s.397(2).
- **Other relevant points:** (i) a declaration under s.393(6) (Form 121, old 15G/15H) is not valid without PAN, so higher-rate TDS applies (s.397(2)(f)(i); FAQ Q15); (ii) an application for a lower/nil deduction certificate under s.395(1) cannot be made without PAN (Form 128 FAQ; Rule 213; s.397(2)(f)(ii)); (iii) the higher rate under s.397(2)(b)(i) does not apply to certain non-resident payees/foreign companies in specified cases (s.397(2)(c) read with Rule 217) — not relevant to resident payees under our codes.
- **Software logic:** determine PAN validity/operative status before each deduction; if missing/invalid/inoperative, use `max(tableRate, rateInForce, floor)` where `floor = 5%` for 1031/1035 and `20%` otherwise. For 1031 with no PAN, 5% applies to the sum exceeding ₹50 lakh (same charging base; only the rate changes). For 1035 without PAN/Aadhaar, the ₹5 lakh individual/HUF relief does not apply (it requires PAN or Aadhaar), so 5% applies from the first rupee to a non-compliant individual/HUF participant as well.

### Sources
- Official — s.397 text (as amended by Finance Act, 2026): <https://www.incometaxindia.gov.in/w/section-397-6>
- Official — FAQs on Higher rate of TDS under s.397(2): <https://www.incometaxindia.gov.in/documents/d/guest/faqs-on-higher-rate-of-tds-under-section-397>
- Official — FAQs on TDS, Q2, Q13, Q15: <https://www.incometaxindia.gov.in/documents/d/guest/faqs-on-tax-deducted-source>
- Official — FAQs on Permanent Account Number (inoperative PAN consequences; Rule 162(3) read with s.397(2)): <https://www.incometaxindia.gov.in/documents/d/guest/faqs-on-permanent-account-number>
- Official — Rule 162: <https://www.incometaxindia.gov.in/w/rule-162-1> (also <https://wm.incometaxindia.gov.in/w/rule-162-1>)
- Official — Form 128 FAQ (PAN mandatory for certificate): <https://www.incometaxindia.gov.in/documents/d/guest/form-128-faqs>

### Confidence
- **High** for the section number, the 20%/5% floors, the split between 1031/1035 and other codes, and the inoperative-PAN consequence via Rule 162(3)(c). (Direct statutory text, Rules, and CBDT FAQs.)

---

## 4. Lower/nil deduction certificate (old s.197; Form 13 → Form 128)

### Answer

- **New section: s.395(1)** of the 2025 Act (old s.197). Where tax is required to be deducted on any income or sum under the Chapter, the payee may apply to the Assessing Officer for deduction at a lower rate or no deduction; if satisfied that the payee's total income justifies it, the AO issues a certificate (s.395(1)(a)–(b)). Once issued under s.395(1)(b) or s.395(6), the payer **shall deduct tax at the rate specified in the certificate, or deduct no tax, till its validity** (s.395(1)(c), as substituted by Finance Act, 2026 w.e.f. 1-4-2026). Unlike old s.197's list of sections, s.395(1) is not limited to a closed list — it covers tax deductible "on any income or sum under this Chapter", so it is available for any of our codes in principle.
- **Application: Form No. 128** (old Form 13), prescribed by **Rule 213** of the Income-tax Rules, 2026; filed **electronically on the TRACES portal** (Form 128 FAQ Q3/Q8/Q9: TRACES → File Forms → Form No. 128; e-verify and submit). PAN is mandatory; Form 128 cannot be submitted without PAN (Form 128 FAQ Q10).
- **Validity and scope — Rule 213(7)/(8):** the certificate is valid for the period of the tax year specified in it unless cancelled by the AO; it is issued **in the name of the person responsible for deducting tax, under advice to the applicant**, and is valid only for a **specified payment from the specified deductor, to the extent of the amount specified** in the certificate. Where the number of deductors is likely to exceed 100 and their details are not available with the applicant, Rule 213(9) allows a certificate in the applicant's name, authorising the applicant to receive specified payments at the lower rate and generate the per-deductor certificate from the Department's portal ("child certificate").
- **How the deductor applies it:** the certificate (or child certificate) is available to the payer electronically/through TRACES; the deductor must verify the certificate on TRACES and **deduct at the nil/lower rate specified in the certificate** for payments covered by it, from the named deductor to the named payee, up to the amount specified and within the validity period. For payments outside the certificate (different deductor, different payment nature, excess over the specified amount, after expiry/cancellation) the ordinary statutory rate applies. If the payee has no PAN/inoperative PAN, no certificate can be issued and s.397(2) applies. Transition: an old s.197 certificate remains valid for payments/credits made on or after 1 April 2026 if issued for lower/nil deduction on projected receivables for TY 2026-27 (CBDT transition FAQ Q4.10).
- **How it shows up in the deductor's return (Form 140, old 26Q):** the Form 140 deductee annexure has:
  - **Column O** — "Reason for non-deduction / Lower deduction / Higher deduction / Threshold / Transporter etc."; **Note 1: write "A" if "lower deduction" or "no deduction" is on account of a certificate under section 395(1)**; and
  - **Column P** — "**Certificate number of certificate issued under section 395 for non-deduction / lower deduction**".
  So the deductor reports flag **A** plus the **certificate number** in the quarter's Form 140. (Form 140 FAQ/notes; the column Q field is for the Form 121 UIN, not the lower-deduction certificate.)
- **How it shows up in Form 168 Part I (and old 26AS):** the credit statement has a **Remarks** column. For new Form 168, multiple secondary commentaries report the printed remarks legend **"F — lower/no deduction certificate u/s 395"**; old 26AS used remarks code **"F" for "Lower/No deduction certificate u/s 197"** (official 26AS sample legend). So on the deductee side the lower-deduction case is indicated by remark **F** (with the tax deducted reflecting the lower/nil rate from the certificate). I did not find any field in Form 168 Part I that displays the certificate number itself — it is the deductor's Form 140 column P that carries the certificate number.
- **Form 131:** the certificate template has no separate certificate-number field for the lower-deduction certificate; it shows the rate of deduction and the amount of tax deducted/deposited (which will reflect the certificate rate). It is generated from the processed Form 140/144.

### Sources
- Official — s.395 text: <https://www.incometaxindia.gov.in/w/section-395-6>
- Official — Rule 213: <https://incometaxindia.gov.in/w/rule-213-1>; Form 128 FAQ: <https://www.incometaxindia.gov.in/documents/d/guest/form-128-faqs>; Form 128: <https://www.incometaxindia.gov.in/documents/d/guest/form-no-128-1>
- Official — FAQs on Interplay and Transition Q4.9–Q4.11 (old s.197 → s.395(1); Form 128; old certificates for TY 2026-27 receivables remain valid): <https://www.incometaxindia.gov.in/documents/20117/43120/Updated-FAQs-on-Interplay%26Transitions.pdf/dda21cfd-28be-d931-ad5c-6459ecbd2ea7>
- Official — Form 140 notes (Note 1: code "A" for certificate u/s 395(1); column P certificate number): <https://www.incometaxindia.gov.in/documents/d/guest/form-no-140-1>; Form 140 FAQ: <https://www.incometaxindia.gov.in/documents/d/guest/form-140-faqs>; comprehensive note: <https://www.incometaxindia.gov.in/documents/d/guest/fn-140>; full reproduced notes: <https://taxbadi.com/forms/form-140>
- Official — old 26AS remarks legend ("F" = Lower/No deduction certificate u/s 197), sample Form 26AS: <http://doc.repository.semtwb.in/attachments/GridAttach/rera/agent/10186000000051/axp_gridattach_6/Form%2026%20AS.pdf>
- Secondary — Rule 213 analysis (validity, specified payment/deductor, amount cap, >100 deductors): TaxClue: <https://taxclue.in/blog/rule-213-income-tax-rules-2026-lower-deduction-certificate-form-128>; Form 168 remarks legend "F" = lower/no deduction certificate u/s 395: <https://cagurujitax.com/new-annual-tax-statement-replaces-form-26as-and-ais-under-the-income-tax-act-2025/>, <https://www.taxcare.in/guides/form-168-annual-tds-statement>; Form 140 remarks code "A" (s.395(1)): TDSMAN: <https://blog.tdsman.com/2026/11/significance-of-the-remarks-in-tds-returns>
- Official — Form 131 template (no separate lower-deduction certificate number field; rate/amount columns): <https://www.incometaxindia.gov.in/documents/d/guest/form-no-131-1>

### Confidence
- **High** for s.395(1), Form 128/Rule 213 mechanics, the "A" + certificate-number reporting in Form 140, and transition validity of old certificates.
- **Medium-High** for the Form 168 remarks code "F" showing a lower/nil deduction certificate (consistent across multiple secondary commentaries and mirrors the old official 26AS legend "F" = lower/no deduction certificate u/s 197, but I did not directly open an official Form 168 specimen legend).
- **Medium** that the certificate number itself is not displayed in Form 168 Part I (no field for it appears in the field lists from secondary sources; could not verify a live Form 168).

---

## 5. Timing: credit or payment, whichever is earlier; transition for a March 2026 credit paid in April 2026

### Answer

- **Timing rule:** under s.393(1)(c), TDS is deductible **at the time of credit of the sum to the account of the payee or at the time of payment in cash or by cheque/draft/any other mode, whichever is earlier**. Credit to a "suspense account" or any other account in the payer's books is deemed credit to the payee (s.393(11)).
- **Which Act governs (transition):**
  - CBDT's "FAQs on Interplay and Transition" **Q2.4**: TDS obligations are governed by the Act applicable to the financial year in which the sum is **paid or credited**; sums paid or credited on or before 31 March 2026 → Income-tax Act, 1961; on or after 1 April 2026 → Income-tax Act, 2025.
  - **Q6.1** (and the e-filing "TDS Compliance" FAQ Q1) gives the exact example: "**Professional fees credited in March, 2026 in books. However, payment is made in April, 2026. In this situation, provisions of the Income-tax Act, 1961 will be applicable and TDS must be deducted in March, 2026.**" Q6.1 states the rule as the "earlier of the event of credit or payment": if the earlier event is on or before 31 March 2026, the 1961 Act applies; if on or after 1 April 2026, the 2025 Act applies. An advance paid in March 2026 but credited in books in April 2026 is likewise governed by the 1961 Act, with TDS in March 2026.
  - The e-filing **Tax Payments FAQ Q6** says the same for contracts/services spanning March–April 2026: if the earlier event of credit or payment lies on or before 31 March 2026 → 1961 Act; if on or after 1 April 2026 → s.393 of the 2025 Act.
- **Applying this to an invoice credited in the payer's books in March 2026 but paid in April 2026:**
  - The credit in March 2026 is the earlier event, so **the Income-tax Act, 1961 governs** and **TDS must be deducted in March 2026** (not April 2026) at the old rates/section (e.g., 194C/194J/194H/194I/194Q/194-O with the old 1961-Act section and old return codes). If the payer deducted only in April 2026 on payment, the deduction is late under the 1961 Act; the obligation still arises under the old Act.
  - **Deposit:** tax deducted in March 2026 under the 1961 Act remains to be deposited under the 1961 Act challan/payment codes (non-government deductor: due 30 April 2026; e-filing Tax Payments FAQ Q8–Q9: "the old challan will be applicable, if the payment/credit to the payee has been done on or before 31.03.2026 … existing challans and payment codes linked to the Income Tax Act 1961 will continue for depositing the tax deducted before 01.04.2026").
  - **Return:** report it in the **Q4 FY 2025-26** quarterly statement under the 1961 Act — **Form 26Q** (non-salary residents; due **31 May 2026**) — not in Form 140. CBDT transition FAQ Q6.10 table: Q4 FY 2025-26 (Jan–Mar 2026) → IT Act, 1961 → 24Q/26Q/27Q/27EQ → due 31 May 2026; Q1 TY 2026-27 (Apr–Jun 2026) → IT Act, 2025 → new Forms (138/140/144/143) → due 31 July 2026. The e-filing TDS Compliance FAQ Q11–Q12: corrections/revised returns for periods up to 31 March 2026 continue under the old Act framework and old forms even if filed after 1 April 2026.
  - **Deductee's credit statement:** for tax deducted in March 2026 under the old Act, credit is reflected in the **AIS for AY 2026-27** (old Act, old section numbers) even if deposited after 1 April 2026, provided the deductor files the Q4 FY 2025-26 return correctly; it is **not** reported in Form 168 for TY 2026-27. CBDT transition FAQ Q6.26–Q6.27 and e-filing TDS Compliance FAQ Q22–Q25: credits for March 2026 map to AY 2026-27 (covered by the 1961 Act) and appear in AIS for AY 2026-27; credits for April 2026 map to TY 2026-27 and appear in Form 168. "The Annual Information Statement for Tax Year 2026-27 will be in Form No. 168 and will reflect information for FY 2026-27 under the new Act"; the AY 2026-27 statement remains AIS (old Act).
  - **Practical software implication:** classify every invoice/payment row by the **earlier of credit date and payment date**; rows whose earlier event is on or before 31 March 2026 belong to the FY 2025-26 (old Act) dataset, even if cash is received in April 2026. Such a row is "old regime" for section, rate, return (26Q) and credit statement (AIS AY 2026-27), and is not part of Form 140/168 TY 2026-27.

### Sources
- Official — CBDT FAQs on Interplay and Transition, Q2.4, Q6.1 (including the March-credited/April-paid example), Q6.10 (quarter-wise forms and due dates), Q6.26–Q6.27 (credit mapping/AIS): <https://www.incometaxindia.gov.in/documents/20117/43120/Updated-FAQs-on-Interplay%26Transitions.pdf/dda21cfd-28be-d931-ad5c-6459ecbd2ea7> (also mirrored at <https://wm.incometaxindia.gov.in/documents/d/guest/income-tax-document-faqs-on-interplay-and-transition>)
- Official e-filing — TDS Compliance FAQs, Q1 (fundamental rule with the exact "professional fees credited March 2026, paid April 2026" example), Q5–Q6, Q11–Q12, Q22–Q25: <https://www.incometax.gov.in/iec/foportal/help/all-topics/e-filing-services/tds-compliance>
- Official e-filing — Tax Payments FAQs, Q4–Q6, Q8–Q9: <https://www.incometax.gov.in/iec/foportal/help/all-topics/e-filing-services/tax-payments-faq>
- Official — s.393(1)(c) and s.393(11): <https://www.incometaxindia.gov.in/w/section-393-6>
- Official — Rule 218 (time and mode of deposit; March due 30 April for non-government deductors): <https://www.incometaxindia.gov.in/w/rule-218-1>
- Official — View Annual Tax Statement: Form 26AS up to AY 2026-27, Form 168 from TY 2026-27 onwards: <https://www.incometaxindia.gov.in/tax-services/process-annual-tax-statement-e-filing-form-26as-form-168>

### Confidence
- **High.** The exact fact pattern is answered in the CBDT transition FAQ Q6.1 and the e-filing TDS Compliance FAQ Q1; the return/deposit/credit mapping is confirmed in the same official sources.

---

## 6. Form 140 quarterly due dates for TY 2026-27; Form 131 certificate issue deadline

### Answer

**Form 140 (old Form 26Q) — quarterly statement of TDS under s.397(3)(b) for payments other than salary to resident deductees (Rule 219(1), Table Sl. No. 3; due dates Rule 219(4)):**

| Quarter of TY 2026-27 | Period covered | Form 140 due date | Form 131 certificate due date (Rule 215(1), Table Sl. No. 2) |
|---|---|---|---|
| Q1 | 1 Apr 2026 – 30 Jun 2026 | **31 July 2026** | **15 August 2026** |
| Q2 | 1 Jul 2026 – 30 Sep 2026 | **31 October 2026** | **15 November 2026** |
| Q3 | 1 Oct 2026 – 31 Dec 2026 | **31 January 2027** | **15 February 2027** |
| Q4 | 1 Jan 2027 – 31 Mar 2027 | **31 May 2027** | **15 June 2027** |

- **Form 140:** s.397(3)(b) of the 2025 Act; Rule 219 of the Income-tax Rules, 2026; Form 140 FAQ Q4 and the Form 140 user manual both give Q1 31 July, Q2 31 October, Q3 31 January, Q4 31 May of the following financial year/tax year. Rule 219(4) table: quarter ending 30 June → 31 July of the financial year; 30 September → 31 October; 31 December → 31 January; 31 March → 31 May of the financial year immediately following the tax year in which deduction is required.
- **Form 131 due date:** Rule 215(1), Table Sl. No. 2 — Form 131 applies to deductions under s.392(7), s.393(1) other than Table Sl. Nos. 2(i), 3(i), 6(ii) and 8(vi) (those use Form 132), and s.393(2)/(3); it is due **"within fifteen days from the due date for furnishing statement of tax deducted at source under rule 219."** The official comprehensive note on TDS certificates spells out the dates as 15 August (Q1), 15 November (Q2), 15 February (Q3) and 15 June of the following financial year (Q4). All ten codes in this memo are covered by Form 131 (none falls in the 2(i)/3(i)/6(ii)/8(vi) exceptions).
- **Certificate is generated only from a filed/processed statement:** Form 131 FAQ Q4–Q5 — the quarterly statement in Form 140/144 must be filed and processed for the certificate to be generated and downloaded from TRACES; a certificate prepared outside TRACES is not valid. The deadline runs from the **due date** of the quarterly statement, not the actual filing date.
- **Form 131 is not the certificate for Form 141 cases:** Form 141 transactions (Table Sl. Nos. 2(i), 3(i), 6(ii), 8(vi) and specified property payments) get Form 132 under Rule 215(1) Table Sl. No. 3, due within 15 days from the due date for the Form 141 challan-cum-statement.

### Sources
- Official — Rule 219: <https://incometaxindia.gov.in/w/rule-219-1>; full text in notified Income-tax Rules, 2026 (G.S.R. 198(E), 20-03-2026), Rule 219(1), (4): <https://www.incometaxindia.gov.in/documents/d/guest/en-notified-it-rules-2026-20-03-2026-pdf>; reproduced at <https://incometax.futani.in/act/rule.php?rule=219>
- Official — Form 140 FAQs (Q4 due dates): <https://www.incometaxindia.gov.in/documents/d/guest/form-140-faqs>; Form 140 user manual: <https://www.incometax.gov.in/iec/foportal/newformpage/forms/form140-um>; comprehensive note on Form 140: <https://www.incometaxindia.gov.in/documents/d/guest/fn-140>
- Official — Rule 215: <https://www.incometaxindia.gov.in/w/rule-215-1>; comprehensive note on TDS certificates (Forms 130–133; dates 15 Aug/15 Nov/15 Feb/15 Jun): <https://www.incometaxindia.gov.in/documents/d/guest/fn-130-131-132-133>; Form 131 FAQs: <https://www.incometaxindia.gov.in/documents/d/guest/form-131-faqs>; Form 131: <https://www.incometaxindia.gov.in/documents/d/guest/form-no-131-1>
- Official — CBDT transition FAQ Q6.10 (Q1 and Q2 due dates for Forms 138/140/144 under the 2025 Act): <https://www.incometaxindia.gov.in/documents/20117/43120/Updated-FAQs-on-Interplay%26Transitions.pdf/dda21cfd-28be-d931-ad5c-6459ecbd2ea7>

### Confidence
- **High** for all eight dates and the 15-day-from-due-date rule (Rule 219, Rule 215, official form FAQs and notes agree).

---

## 7. Fields in a Form 168 Part I TDS row (and old 26AS Part A); booking status codes and meanings

### Answer

**Two things share the name "Form 168" for TY 2026-27.** (i) The notified **Form 168** under Rule 245 (read with s.510) is the Annual Information Statement (AIS) template — Part A (particulars of the person) and Part B (nature of information, including TDS/TCS) — auto-generated and available on the e-filing portal; (ii) the **TRACES "Annual Tax Statement"** downloaded for TY 2026-27 is also branded **Form 168 / Annual Tax Statement**, replacing Form 26AS. Its TDS section is **Part I — Details of Tax Deducted at Source**, corresponding to Part A of old Form 26AS. The field list below describes the Part I statement view that the user downloads/sees; the official Form 168 FAQ/fn-168 confirms the form's existence, Rule 245/s.510 mapping, and Part A/Part B AIS structure, but I could not open a live specimen or an official field-by-field Part I layout document; the detailed field list is therefore drawn from official old-26AS layout plus multiple consistent 2026 commentaries on the new TRACES Form 168 (confidence **Medium** at field level).

**Deductor-wise summary block (per deductor in Part I / old 26AS Part A):**
- Name of deductor
- **TAN of deductor** (old 26AS) — Form 168 also carries **PAN of deductor** alongside TAN
- Total amount paid/credited
- Total tax deducted (includes TDS + surcharge + cess)
- Total TDS deposited

**Transaction-level row (expand the deductor):**

| # | Field | Meaning |
|---|---|---|
| 1 | **Section / Section Code** | Old 26AS Part A prints the old section (e.g., 194C/194J); **Form 168 prints the four-digit TRACES section/payment code** (e.g., 1023, 1024, 1026, 1027, 1028, 1006, 1009, 1008, 1031, 1035), with a legend at the end of the statement giving the section and description for each code |
| 2 | **Transaction Date** | Date of payment or credit to the deductee as reported by the deductor |
| 3 | **Status of Booking** | Whether the reported deduction has been matched with the tax deposited/verified; see codes below |
| 4 | **Date of Booking** | Date on which the entry was booked in the tax credit system after processing the deductor's statement (roughly, return processing/booking date) |
| 5 | **Remarks** | System/correction remarks, e.g., correction by deductor, lower/no deduction certificate, transporter, etc. See remarks codes below |
| 6 | **Amount Paid / Credited** | Amount of payment/credit reported by the deductor for that transaction. **Not** the same as taxable income and not the net amount received in the bank |
| 7 | **Tax Deducted** | TDS reported as deducted for that transaction (includes surcharge and cess where applicable) |
| 8 | **TDS Deposited** | TDS reported as deposited against that transaction |

- **Correction/reversal rows:** old 26AS shows corrected/reversed entries as **negative** "Amount Paid/Credited", "Tax Deducted" and "TDS Deposited" rows (with remarks such as G = reprocessing of statement); 2026 commentary on Form 168/converter tools similarly notes corrections/reversals are retained as negative values. Software parsing Form 168 should net these negative rows rather than treating them as positive credits.
- **Header fields** of the statement: PAN, PAN status (e.g., "Active and Operative"), name and address of the assessee, "Tax Year" 2026-27, and "Data updated till" date; summary tiles show total TDS, total TCS, total TDS/TCS demand outstanding, TDS/TCS refund issued.

**Booking status codes:**

| Code | Meaning | Old Form 26AS Part A (1961 Act) | New Form 168 Part I (TY 2026-27, 2025 Act) |
|---|---|---|---|
| **F — Final** | Deductor's payment details match the tax deposited in the bank; for government deductors, the booking in the Government account has been verified with the PAO's payment details. Credit is safe to claim. | **Official legend: F = Final** | **Documented (Final)**; multiple 2026 commentaries say Form 168 prints the words (Final/Matched/Unmatched/Overbooked) rather than letters |
| **M — Matched** | Challan details in the TDS statement match the details available in OLTAS; credit available subject to final verification | Not in old 26AS legend | **Documented in 2026 commentaries for Form 168** |
| **U — Unmatched** | Deductor has not deposited the tax or has furnished incorrect particulars of tax payment; final credit only once payment details match the deposit/statement | **Official legend: U = Unmatched** | **Documented** |
| **O — Overbooked** | Challan details matched, but the amount claimed in the statement is more than the amount deposited/available against the challan; final credit only after the deductor reduces the claim or makes the additional payment | **Official legend: O = Overbooked** | **Documented** |
| **P — Provisional** | Provisional credit for statements filed by **Government deductors** (book entry, Form 24G/BIN); becomes Final (F) on verification of payment details by the PAO | **Official legend: P = Provisional** | **Found only in old 26AS/official TRACES material; I did not find a 2026 source listing P for Form 168.** Treat as legacy/government-deductor provisional status, unconfirmed for new Form 168 |
| **Z** | **Not a booking status.** In Form 140/144 the deductee annexure reason code **"Z"** means no deduction/lower deduction in view of a notification issued under s.400(1) (old s.197A(1F) notifications) | — | — |

*Note on "M" and "F" in new Form 168:* the 2026 commentaries consistently list F (Final), M (Matched), U (Unmatched) and O (Overbooked) for Form 168, and say entries marked Final or Matched may be considered for credit; unconfirmed/unmatched rows need deductor correction. I could not directly inspect an official Form 168 specimen legend, so verify against the legend printed on the live statement before hard-coding any other code.

**Remarks codes reportedly printed in Form 168 Part I (2026 commentaries; old 26AS official legend in brackets where it differs):**

| Remark code | Meaning (Form 168, 2026 commentary) |
|---|---|
| A | Rectification of error in challan uploaded by bank |
| B | Rectification of error in statement uploaded by deductor/collector |
| D | Rectification of error in Form No. 137 filed by Accounts Officer |
| E | Rectification of error in challan by Assessing Officer |
| **F** | **Lower/no deduction certificate under section 395** (old 26AS: "F" = Lower/No deduction certificate u/s 197) |
| G | Reprocessing of statement |
| T | Transporter |
| W | Part III details as submitted by deductor/collector |

### Sources
- Official — Form 168 FAQs (s.510 / Rule 245 mapping; AIS definition; Part A/Part B; TDS/TCS information): <https://www.incometaxindia.gov.in/documents/d/guest/form-168-faqs>; Form 168 guidance notes: <https://www.incometaxindia.gov.in/documents/d/guest/fn-168>; "View Annual Tax Statement" (Form 26AS up to AY 2026-27; Form 168 from TY 2026-27 onwards): <https://www.incometaxindia.gov.in/tax-services/process-annual-tax-statement-e-filing-form-26as-form-168>
- Official — FAQs on TDS Q10/Q12/Q17 (TDS credit/Form 168 contents and reliance): <https://www.incometaxindia.gov.in/documents/d/guest/faqs-on-tax-deducted-source>
- Official — old Form 26AS sample with Part A columns and legends (U, P, F, O; remarks "F" = lower/no deduction u/s 197; negative correction rows): <http://doc.repository.semtwb.in/attachments/GridAttach/rera/agent/10186000000051/axp_gridattach_6/Form%2026%20AS.pdf>; TRACES taxpayer FAQ on Form 26AS/Annual Tax Statement (Parts; booking status link): <https://traces61contents.tdscpc.gov.in/en/faq-taxpayer-26AS-general.html>
- Secondary (2026) — Form 168 Part I fields, deductor PAN addition, statuses F/M/U/O and remarks codes: TaxCare: <https://www.taxcare.in/guides/form-168-annual-tds-statement>; CA Pooja Gupta (cagurujitax): <https://cagurujitax.com/new-annual-tax-statement-replaces-form-26as-and-ais-under-the-income-tax-act-2025/>; Easy Smart Shop: <https://easysmartshop.in/2026/income-tax-act-2025-introduction-of-a-new-annual-tax-statement-alongside-ais/>; myITreturn help (deductor summary and transaction-level fields): <https://help.myitreturn.com/hc/en-us/articles/59708046692377-How-to-Read-TDS-Details-in-Form-26AS-Explainer-and-Step-by-Step-Procedure>; TaxConcept (deductor PAN + TAN in Form 168): <https://taxconcept.net/income-tax/annual-tax-statement-changes-form-168-vs-form-26as/>; Karnani & Co converter (Form 168 same layout as 26AS, reversals negative): <https://www.karnanico.com/convert-26as-168-text-file-to-excel/>
- Official — "Z" as Form 140 reason code (Note 13: notification u/s 400(1)): <https://www.incometaxindia.gov.in/documents/d/guest/form-no-140-1>; reproduced full notes: <https://taxbadi.com/forms/form-140>; TDSMAN remarks guide: <https://blog.tdsman.com/2026/11/significance-of-the-remarks-in-tds-returns>

### Confidence
- **High** for old Form 26AS Part A fields, old booking statuses F/U/P/O and remarks F = lower/no deduction certificate (official sample + TRACES FAQ).
- **Medium** for the new Form 168 Part I field-by-field layout, the added deductor PAN, statuses F/M/U/O (including whether P still appears for government deductors), and the Form 168 remarks code list: multiple 2026 secondary commentaries agree, but an official live Form 168 specimen/legend could not be opened directly in this research.
- **High** that "Z" is not a booking status (it is a Form 140/144 reason code for notifications under s.400(1)).

---

## 8. Fields on a Form 131 certificate (old Form 16A)

### Answer

Form 131 is the TDS certificate under **s.395(4)(a)** read with **Rule 215(1) [Table: Sl. No. 2]**, for tax deducted at source other than salary (s.392) / specified senior-citizen pension or interest under s.393(1) Sl. No. 8(iii), and other than the Form 141-type cases that use Form 132. It is generated from TRACES on processing the quarterly statement in Form 140 or 144, and must be downloaded from TRACES and signed digitally or manually by the deductor.

**Structure and fields (official Form 131 template):**

- **Top:** Certificate No.; "Last updated on".
- **Part A — Details of the deductor:**
  1. Name
  2. Address
  3. Permanent Account Number (PAN)
  4. Tax Deduction and Collection Account Number (TAN)
  5. Email id
  6. Contact number (country code; number)
  7. **Tax year**
  8. **Quarter of tax year**
- **Part A — Details of the deductee:**
  9. Name
  10. Address
  11. Permanent Account Number (PAN)
- **Part B — Summary of payment:**
  - Sl. No.; **Nature of payment**; **Amount paid/credited**; **Date of payment/credit** (dd/mm/yyyy); Total.
- **Part B — Summary of tax deducted at source in respect of deductee:**
  - Quarter; **Receipt numbers of original quarterly statements of TDS under s.397(3)(b)** (i.e., the Form 140/144 receipt number); **Amount of tax deducted**; **Rate at which tax is deducted at source**; **Amount of tax deposited / adjusted**.
- **Part B — Item I: Details of tax deducted and deposited in the Central Government account through book adjustment** (government deductors; payment-wise details): Sl. No.; Tax deposited; Book Identification Number (BIN); Receipt numbers of Form No. 137; DDO serial number in Form No. 137; Date of transfer voucher; Status of matching with Form No. 137; Total.
- **Part B — Item II: Details of tax deducted and deposited in the Central Government account through challan** (non-government deductors): Sl. No.; Tax deposited; Challan Identification Number (CIN); BSR Code of the bank branch; Date on which tax deposited; Challan Serial Number; Status of matching with TIN 2.0; Total.
- **Declaration:** name of person responsible for deduction, PAN, capacity/designation, name of deductor; certifies that a sum of ₹…… [in words] has been deducted and deposited to the credit of the Central Government and that the information is true, complete and correct and based on books of account, documents, TDS statements, TDS deposited and other records; Place, Date, Signature, Name, Designation.

**Points to note for software:**
- Form 131 is issued **quarterly** (not per invoice); it summarises payments and TDS for the deductee for the quarter, with receipt number and challan/book-adjustment details.
- The official Form 131 template has **no separate column for the four-digit section code** — it has "Nature of payment" — and **no field for a lower-deduction certificate number**. It shows the **rate** ("Rate at which tax is deducted at source") and the amount of tax deducted, which will reflect any s.395(1) certificate rate. Do not expect the section code or lower-deduction certificate number on the certificate face as per the notified template.
- Rule 215(3) permits a duplicate Form 131 if the original is lost and a request is made, certified as duplicate; Rule 215(4) makes digital signature optional. The official comprehensive note on certificates also refers to the challan particulars captured against the tax deposited (BSR code of the bank, date of deposit, challan serial number, etc.).
- Forms 130–133 correspond to old Forms 16/16A/16B–16E/27D; Form 131 = old Form 16A.

### Sources
- Official — Form 131 (full text/template, rows 1–11, Part B tables I & II, declaration): <https://www.incometaxindia.gov.in/documents/d/guest/form-no-131-1>; PDF: <https://www.incometaxindia.gov.in/documents/20117/16508534/form-no-131.pdf/b9d3c416-9391-433f-60e8-bea625bc76a4>
- Official — Rule 215: <https://www.incometaxindia.gov.in/w/rule-215-1>; comprehensive note on TDS certificates (Forms 130–133; purpose, who requests, due dates, structure): <https://www.incometaxindia.gov.in/documents/d/guest/fn-130-131-132-133>; Form 131 FAQs (issued by deductor; must be downloaded from TRACES; requires Form 140/144 filed and processed; corrections via revised statement): <https://www.incometaxindia.gov.in/documents/d/guest/form-131-faqs>
- Secondary — reproduced Part A/Part B fields and change notes: CrossCheck AI: <https://crosscheckai.in/forms/form-131>; Ebizfiling: <https://ebizfiling.com/blog/form-131-of-income-tax-act-process-and-applicability>

### Confidence
- **High.** The field list is taken from the official Form 131 template text and Rule 215, corroborated by the official comprehensive note and Form 131 FAQ.

---

## 9. Rounding: is TDS rounded to the nearest rupee? (old s.288B / rule; 2025 Act equivalent)

### Answer

**Short answer: No current statutory provision requires per-deduction TDS to be rounded to the nearest rupee, and current s.288B / s.516 do not say that. The "nearest rupee" rounding of TDS is a legacy/utility practice, and under the 2025 Act there is no TDS-specific rounding provision at all.**

- **Current old s.288B (1961 Act):** "Any amount payable, and the amount of refund due, under the provisions of this Act shall be rounded off to the nearest multiple of ten rupees and for this purpose any part of a rupee consisting of paise shall be ignored and thereafter if such amount is not a multiple of ten, then, if the last figure in that amount is five or more, the amount shall be increased to the next higher amount which is a multiple of ten and if the last figure is less than five, the amount shall be reduced to the next lower amount which is a multiple of ten." It is headed "Rounding off amount payable and refund due" and does **not** mention tax deductible at source.
- **History — why "s.288B = TDS rounding to nearest rupee" is a stale statement:** the pre-2006 s.288B (inserted by Finance Act, 1966) read: "The amount of tax (**including tax deductible at source** or payable in advance), interest, penalty, fine or any other sum payable, and the amount of refund due … shall be rounded off to the nearest rupee…" (CBDT Circular No. 49 dated 16-11-1970 explains that rounding; paise of 50 or more rounded up to one rupee, less than 50 ignored). That version was **substituted by the Taxation Laws (Amendment) Act, 2006 (Act 29 of 2006), s.19, w.e.f. 13-7-2006**, with the present "amount payable and refund due — nearest multiple of ₹10" text. So the explicit TDS-rounding-to-nearest-rupee rule ceased to exist in 2006.
- **2025 Act equivalent: s.516** — "The amount of total income computed or any amount payable or refundable under this Act, shall be rounded off to the nearest multiple of ₹10 ignoring any part of a rupee consisting of paise and thereafter if such amount is not a multiple of ten, then— (a) such amount shall be increased to the next higher amount which is a multiple of ten, if the last figure in that amount is five or more; or (b) such amount shall be reduced to the next lower amount which is a multiple of ten, if the last figure in that amount is less than five, and the amount so rounded off shall be deemed to be the total income of the assessee or the amount payable or refundable, as the case may be, under this Act." Official FAQs on Computation of Tax confirm s.516 is the rounding rule for total income and tax payable/refundable (nearest multiple of ten). It does not mention TDS deducted by a deductor at source, and there is no corresponding rounding provision in Chapter XIX (ss.392–398) or in Rules 215–219 for Form 140/Form 131.
- **Operational position for TY 2026-27 (secondary/current practice reporting — treat as unsettled):**
  - TRACES deductor FAQ: "Rounding off under section 288B is allowed at the statement level, not at the Deductee row level." This itself indicates no per-deductee-row rounding is built into statement processing.
  - **Form 141 user manual (official e-filing):** for Form 141 challan-cum-statement, "Amount of Tax Deducted at Source" is auto-calculated as "Amount on which Tax is Liable to be Deducted × Rate at which Tax is Deposited" and is **"Rounded off to Nearest Rupee"** (e.g., in the Schedule C/6(ii) field table; the same auto-calculation description appears for the Form 141 schedule fields). So the Form 141 utility rounds to the nearest rupee.
  - **Regular quarterly returns (Form 140 etc.):** TDSMAN (Aug 2026), reviewing Q1 TY 2026-27 processing, reports: "The earlier provision of rounding TDS to the nearest rupee was also removed. Consequently, this has resulted in defaults owing to short deductions of a few paise… we strongly recommend depositing the differential amount and filing the necessary correction statement wherever such short deductions are reflected." A practitioner post (Aug 2026) similarly reports demand of the fractional paise where TDS of ₹1,923.30 was reported as ₹1,923, while noting the old 1961 utility generally rounded to nearest rupee and that demands below ₹5 may be rounded off to Nil under s.516.
  - **Practical workaround seen in the market:** NHIT's investor FAQ for TY 2026-27 states that the TDS payment challan does not permit deposit in decimals, so TDS is rounded **up to the next rupee** (to avoid short deduction/penalty and rate-mismatch in returns), and unitholders claim credit for the rounded-up TDS. Other market participants round to the nearest rupee or deposit the differential.
  - **Legacy/conflicting page:** an old departmental TDS overview page on wm.incometaxindia.gov.in still states "Rounding Off: TDS amounts are rounded to the nearest multiple of Rs. 10." That statement matches the pre-2006 s.288B, not the current statutory text, and conflicts with the TRACES FAQ (statement-level only, not deductee row level) and with Form 141's nearest-rupee auto-calculation. Do not encode "round each TDS deduction to nearest ₹10."
- **What the software should do:** compute TDS at the exact rate on the exact base using precise arithmetic (e.g., paise/integer arithmetic), and store the unrounded amount; present the rounded rupee amount with a clear rounding policy and reconciliation to the challan/statement. A defensible default is **round half-up to the nearest rupee per deduction** (matches the Form 141 utility and traditional practice), while flagging that under the new Act TRACES may raise paise-level short-deduction defaults where a rounded-down figure is reported; some payers round up to the next rupee to avoid short deduction. **Never** apply nearest-₹10 rounding per row. Because there is no explicit statutory rule, expose this as a configurable policy rather than a hard-coded legal rule, and verify against the TRACES Demand/Justification Report after each quarter.

### Sources
- Official — current s.288B text: <https://www.incometaxindia.gov.in/w/section-288b-59>; footnote/history of substitution (pre-2006 text; "Substituted by the Taxation Laws (Amendment) Act, 2006, w.e.f. 13-7-2006"): <https://incometaxindia.gov.in/w/section-288b-9>; Indian Kanoon (Act 29 of 2006, s.19, w.e.f. 13.7.2006): <https://indiankanoon.org/doc/100896250>
- Official/reproduction — CBDT Circular No. 49 dated 16-11-1970 (pre-2006 s.288B rounded tax including TDS to nearest rupee): <https://vildirect.com/data/Circulars/Circular/1970/1970_itCir49.htm>; analysis: <https://taxnotice.vittsphere.com/caselaw/circular/1970/49/>
- Official — FAQs on Computation of Tax, Q5 and Q11 (s.516 rounding to nearest multiple of ten; illustration ignoring paise): <https://www.incometaxindia.gov.in/documents/d/guest/faqs-on-computation-of-tax-1>; s.516 bare text reproduced at ZipLaw: <https://ziplaw.in/income-tax-act-2025/section-516/>; CrossCheck AI side-by-side 288B/516: <https://crosscheckai.in/sections/section-516-rounding-off-total-income-amount-payable>
- Official (TRACES) — FAQ Q4: "Rounding off under section 288B is allowed at the statement level, not at the Deductee row level": <https://traces61contents.tdscpc.gov.in/en/faq-dedu-default-general.html>
- Official e-filing — Form 141 user manual (TDS amount auto-calculated and "Rounded off to Nearest Rupee"): <https://www.incometax.gov.in/iec/foportal/help/all-topics/e-filing-services/form-141-challan-cum-statement-deduction-tax-us-3931-UM>
- Secondary/current practice — TDSMAN, "Key expected TDS updates after Q1 – TY 2026-27" (12 Aug 2026), item 2 "Rounding-off of TDS Amount": <https://blog.tdsman.com/2026/08/key-expected-tds-updates-after-q1-ty-2026-27/>; NHIT Investor FAQs TY 2026-27, Q25 (challan cannot accept decimals; TDS rounded up to next rupee): <https://nhit.co.in/pdf/investor-services/NHIT-Investor%20FAQs-TY%202026-27.pdf>; practitioner post (Inaam I., Aug 2026, fractional demand example and s.516 below-₹5 nil rounding): <https://www.linkedin.com/posts/inaam-i-882808a6_tds-incometax-incometaxact2025-activity-7493194470901841920-pT9l>
- Conflicting legacy page — wm.incometaxindia.gov.in TDS overview ("TDS amounts are rounded to the nearest multiple of Rs. 10"): <https://wm.incometaxindia.gov.in/web/guest/w/tax-deduction-at-source-tds->

### Confidence
- **High** that current s.288B (nearest ₹10; amounts payable/refunds) and s.516 (nearest ₹10; total income/amounts payable or refundable) do not prescribe rounding of individual TDS deductions, and that the old explicit TDS-rounding version of s.288B was substituted w.e.f. 13-7-2006.
- **Medium-High** on the operational picture for TY 2026-27 (Form 141 utility nearest rupee; TRACES Q1 paise-level defaults reported by TDSMAN/practitioners; some payers round up) — these are secondary/current-practice reports and no CBDT relaxation or clarification on rounding under the 2025 Act was located as of 18 Dec 2026.

---

## Open questions and items to verify before hard-coding

1. **₹50,000 threshold for 1026 vs 1027 — per category or combined?** The Table, the old s.194J structure and CA commentary indicate the ₹50,000 is tested separately for professional fees, technical fees, royalty and s.26(2)(h) sums; however, no CBDT FAQ/circular under the 2025 Act or TRACES utility validation note was located on a payee receiving two categories from the same deductor. The software should track category-level aggregates per payee (likely correct) but flag mixed-category payees for review; confirm against the NSDL/TRACES return-preparation utility or a CBDT clarification.
2. **GST exclusion under the 2025 Act** rests on s.536(2)(j) carrying forward Circulars 23/2017 and 13/2021; no 2025-Act-specific circular/FAQ/rule was found. Confirm whether CBDT restates it for TY 2026-27, and obtain a specific position for **1035 e-commerce** and for **works contracts** with separately shown GST.
3. **Form 168 Part I live layout/legend:** detailed fields, deductor PAN, statuses F/M/U/O (and whether P survives for government deductors), and remarks code F were verified only through multiple consistent secondary sources plus old 26AS official material. Download a live Form 168 / official specimen legend and map its exact columns before building a production parser; support negative reversal rows.
4. **Rounding under the new Act:** no statutory per-deduction rounding rule exists; Form 141 utility rounds to nearest rupee, while Q1 TY 2026-27 reports indicate paise-level short-deduction defaults for regular returns, and some payers round up. Watch for any CBDT/TRACES clarification or relaxation; keep rounding policy configurable and reconcile to the TRACES Demand/Justification Report.
5. **1035 when gross sales cross ₹5 lakh:** statutory text and majority commentary say TDS at 0.1% on the entire gross amount once the ₹5 lakh limit is exceeded; at least one secondary source says only on the excess/going forward. Confirm via CBDT/TRACES guidance; code the whole-gross reading with a configurable flag if needed.
6. **1005 insurance commission discrepancy (outside this memo's 10 codes):** some secondary charts show 2%/10%, while the official TDS Rates page shows 5% for Sl. No. 1(i). Not researched further here; do not reuse this memo for 1005.
7. **Interest/penalty for late deposit** was excluded as instructed; note only that s.516's nearest-₹10 rounding can affect small TRACES demands (< ₹5 rounded to Nil per practitioner reports) and that s.398/411 are the new interest/penalty provisions (not verified for this memo).
