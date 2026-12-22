from urllib.parse import urlsplit

# Detection flags a platform for diagnostics. All live form actions require DOM verification.
HOSTS = {
    "Greenhouse": ("greenhouse.io",),
    "Lever": ("lever.co",),
    "Ashby": ("ashbyhq.com",),
    "Workday": ("myworkdayjobs.com","myworkdaysite.com"),
    "SmartRecruiters": ("smartrecruiters.com",),
    "iCIMS": ("icims.com",),
    "Workable": ("workable.com",),
    "BambooHR": ("bamboohr.com",),
    "Taleo": ("taleo.net",),
    "SAP SuccessFactors": ("successfactors.com","successfactors.eu"),
    "Oracle Recruiting": ("oraclecloud.com",)
}


def identify(url):
    parts = urlsplit(url)
    host = (parts.hostname or "").lower()
    platform = next((name for name,suffixes in HOSTS.items()
                     if any(host==s or host.endswith("."+s) for s in suffixes)),"Generic")
    # Hosted ATSs share a domain across employers. Default to the exact posting for
    # ambiguous URLs rather than allowing an answer to cross tenant boundaries.
    origin = f"{parts.scheme}://{parts.netloc}"
    scope = url if platform!="Generic" else origin
    segment = parts.path.strip("/").split("/")[0]
    if platform in ("Greenhouse","Lever","Ashby") and segment and segment not in ("embed","jobs","application"):
        scope = origin+"/"+segment
    return platform,scope

