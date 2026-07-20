"""ISO-3166-1 alpha-2 -> region, for the ~94 country codes actually present
in bands.country plus whatever the MusicBrainz cache can backfill.

Two tiers, both mechanical and inspectable rather than hand-curated per
country:

  1. OWN_REGION_THRESHOLD: a country with at least this many bands in our
     data gets its own named region (its ISO_NAME) — specific enough for
     queries like "UK punk" or "Japanese city pop". The bar is data volume,
     not editorial judgment about which countries "deserve" a region.
  2. Everyone else groups into a continent/sub-continent bucket
     (CONTINENT_BUCKET), modeled on the UN M49 geoscheme
     (https://unstats.un.org/unsd/methodology/m49/) so the grouping traces
     to an external standard instead of an invented taxonomy.

MusicBrainz-specific placeholders — SU (dissolved USSR) and XW (its
"[Worldwide]" unknown-origin placeholder) — resolve to None. Neither is a
real place; region stays unknown rather than guessed.
"""

OWN_REGION_THRESHOLD = 15

ISO_NAME: dict[str, str | None] = {
    "AF": "Afghanistan", "AM": "Armenia", "AO": "Angola", "AR": "Argentina",
    "AT": "Austria", "AU": "Australia", "BA": "Bosnia and Herzegovina",
    "BE": "Belgium", "BJ": "Benin", "BR": "Brazil", "CA": "Canada",
    "CD": "DR Congo", "CH": "Switzerland", "CI": "Ivory Coast", "CL": "Chile",
    "CM": "Cameroon", "CN": "China", "CO": "Colombia", "CR": "Costa Rica",
    "CU": "Cuba", "CV": "Cape Verde", "CZ": "Czechia", "DE": "Germany",
    "DK": "Denmark", "DO": "Dominican Republic", "DZ": "Algeria",
    "EC": "Ecuador", "EE": "Estonia", "EG": "Egypt", "ES": "Spain",
    "FI": "Finland", "FR": "France", "GB": "United Kingdom", "GD": "Grenada",
    "GH": "Ghana", "GM": "Gambia", "GN": "Guinea", "GP": "Guadeloupe",
    "GR": "Greece", "GT": "Guatemala", "HK": "Hong Kong", "HR": "Croatia",
    "HT": "Haiti", "HU": "Hungary", "ID": "Indonesia", "IE": "Ireland",
    "IL": "Israel", "IN": "India", "IQ": "Iraq", "IR": "Iran", "IS": "Iceland",
    "IT": "Italy", "JM": "Jamaica", "JP": "Japan", "KR": "South Korea",
    "KZ": "Kazakhstan", "LB": "Lebanon", "LK": "Sri Lanka", "LT": "Lithuania",
    "LU": "Luxembourg", "MC": "Monaco", "MD": "Moldova",
    "MK": "North Macedonia", "ML": "Mali", "MT": "Malta", "MX": "Mexico",
    "MZ": "Mozambique", "NG": "Nigeria", "NL": "Netherlands", "NO": "Norway",
    "NZ": "New Zealand", "PA": "Panama", "PE": "Peru", "PH": "Philippines",
    "PK": "Pakistan", "PL": "Poland", "PR": "Puerto Rico", "PT": "Portugal",
    "PY": "Paraguay", "RO": "Romania", "RS": "Serbia", "RU": "Russia",
    "SE": "Sweden", "SG": "Singapore", "SK": "Slovakia", "SN": "Senegal",
    "SY": "Syria", "TN": "Tunisia", "TR": "Turkey", "TT": "Trinidad and Tobago",
    "TW": "Taiwan", "UA": "Ukraine", "UG": "Uganda", "US": "United States",
    "VE": "Venezuela", "VG": "British Virgin Islands",
    "VI": "U.S. Virgin Islands", "ZA": "South Africa",
    "SU": None,  # dissolved USSR — not a resolvable modern country
    "XW": None,  # MusicBrainz "[Worldwide]" placeholder — not a place
}

CONTINENT_BUCKET: dict[str, str] = {
    # North America / Caribbean & Central America
    "CA": "North America", "US": "North America", "MX": "North America",
    "PR": "Caribbean & Central America", "GT": "Caribbean & Central America",
    "CR": "Caribbean & Central America", "PA": "Caribbean & Central America",
    "DO": "Caribbean & Central America", "HT": "Caribbean & Central America",
    "CU": "Caribbean & Central America", "JM": "Caribbean & Central America",
    "GD": "Caribbean & Central America", "TT": "Caribbean & Central America",
    "VG": "Caribbean & Central America", "VI": "Caribbean & Central America",
    "GP": "Caribbean & Central America",
    # South America
    "AR": "South America", "BR": "South America", "CO": "South America",
    "CL": "South America", "EC": "South America", "PE": "South America",
    "PY": "South America", "VE": "South America",
    # Europe, by UN M49 sub-region
    "DE": "Western Europe", "FR": "Western Europe", "NL": "Western Europe",
    "BE": "Western Europe", "AT": "Western Europe", "CH": "Western Europe",
    "LU": "Western Europe",
    "GB": "Northern Europe", "SE": "Northern Europe", "NO": "Northern Europe",
    "FI": "Northern Europe", "IE": "Northern Europe", "DK": "Northern Europe",
    "EE": "Northern Europe", "IS": "Northern Europe", "LT": "Northern Europe",
    "IT": "Southern Europe", "ES": "Southern Europe", "PT": "Southern Europe",
    "GR": "Southern Europe", "BA": "Southern Europe", "MK": "Southern Europe",
    "RS": "Southern Europe", "HR": "Southern Europe", "MT": "Southern Europe",
    "RU": "Eastern Europe", "PL": "Eastern Europe", "CZ": "Eastern Europe",
    "HU": "Eastern Europe", "RO": "Eastern Europe", "SK": "Eastern Europe",
    "UA": "Eastern Europe", "MD": "Eastern Europe",
    "MC": "Western Europe",
    # Africa
    "BJ": "West Africa", "GH": "West Africa", "GM": "West Africa",
    "GN": "West Africa", "ML": "West Africa", "NG": "West Africa",
    "SN": "West Africa", "CI": "West Africa",
    "AO": "Middle Africa", "CM": "Middle Africa", "CD": "Middle Africa",
    "ZA": "Southern Africa",
    "DZ": "North Africa", "EG": "North Africa", "TN": "North Africa",
    "MZ": "East Africa", "UG": "East Africa",
    # Asia
    "JP": "East Asia", "CN": "East Asia", "HK": "East Asia", "TW": "East Asia",
    "KR": "East Asia",
    "ID": "Southeast Asia", "PH": "Southeast Asia", "SG": "Southeast Asia",
    "IN": "South Asia", "PK": "South Asia", "LK": "South Asia", "AF": "South Asia",
    "IR": "South Asia",
    "IL": "Western Asia", "IQ": "Western Asia", "LB": "Western Asia",
    "SY": "Western Asia", "AM": "Western Asia", "TR": "Western Asia",
    "KZ": "Central Asia",
    # Oceania
    "AU": "Oceania", "NZ": "Oceania",
}


def region_for(country_code: str | None, own_region_countries: set[str]) -> str | None:
    """The region for a normalized ISO-3166-1 alpha-2 code.

    `own_region_countries` is the set of codes that clear
    OWN_REGION_THRESHOLD in the current data — computed by the caller from
    live counts so the tiering stays correct as the dataset grows, rather
    than being frozen into this module.
    """
    if not country_code:
        return None
    name = ISO_NAME.get(country_code)
    if name is None:
        return None
    if country_code in own_region_countries:
        return "UK" if country_code == "GB" else name
    return CONTINENT_BUCKET.get(country_code)
