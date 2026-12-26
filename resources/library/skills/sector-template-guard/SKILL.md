---
name: sector-template-guard
description: Pick the right analysis template for the company type (bank, insurer, REIT, utility, asset manager, oil and gas, software, other) and warn when metrics are not comparable. Use before building comps, a model or a ratio table.
---
# Sector template guard

Decide the company type from its filings, then use the matching metrics. Say which template you used and why.
- **Banks**: net interest margin, efficiency ratio, CET1 and capital ratios, loan growth, credit costs, tangible book value, return on tangible equity. Not EBITDA or enterprise value multiples.
- **Insurers**: combined ratio, premiums written, reserve development, investment yield, book value per share, return on equity.
- **REITs**: funds from operations (FFO), adjusted FFO, net asset value, occupancy, same-property net operating income, net debt to EBITDA.
- **Utilities**: rate base, allowed return, capital plan, earnings per share growth, payout ratio.
- **Asset managers**: assets under management, fee rate, net flows, fee-related earnings.
- **Oil and gas**: reserves, production, lifting cost, netback, cash flow per share, net asset value.
- **Software and subscription**: recurring revenue, retention, rule-of-40, cash flow margin, stock-based compensation treatment.
- **Others**: say "general industrial template".
**Non-comparable warnings**: flag a peer when it differs in fiscal year end, accounting standard (US GAAP vs IFRS), currency, segment mix, lease treatment, or one-off items; say whether you adjusted or left as reported. Never put two different company types in one multiple table without a warning.
