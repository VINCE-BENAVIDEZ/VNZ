
const DNS_PROVIDERS = [
    {
        name: "Google DNS",
        url: "https://dns.google/resolve"
    },
    {
        name: "Cloudflare DNS",
        url: "https://cloudflare-dns.com/dns-query"
    }
];

const IP_RDAP_API = "https://rdap.org/ip/";

const lookupForm = document.getElementById("lookupForm");
const domainInput = document.getElementById("domainInput");
const lookupBtn = document.getElementById("lookupBtn");
const buttonText = document.getElementById("buttonText");
const spinner = document.getElementById("spinner");

const results = document.getElementById("results");
const errorBox = document.getElementById("errorBox");
const copyBtn = document.getElementById("copyBtn");

let latestResultsText = "";

const DNS_TYPES = {
    A: 1,
    NS: 2,
    MX: 15,
    TXT: 16,
    AAAA: 28
};

// Normalize domain
function normalizeDomain(value) {
    let domain = value.trim().toLowerCase();

    domain = domain.replace(/^https?:\/\//, "");
    domain = domain.split("/")[0];
    domain = domain.split("?")[0];
    domain = domain.split("#")[0];
    domain = domain.split(":")[0];

    return domain.replace(/\.$/, "");
}

// Validate domain
function isValidDomain(domain) {
    if (!domain || domain.length > 253 || !domain.includes(".")) {
        return false;
    }

    const labels = domain.split(".");

    return labels.every(label =>
        label.length >= 1 &&
        label.length <= 63 &&
        /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(label)
    );
}

// DNS lookup with Google and Cloudflare fallback
async function getDNSRecords(domain, type) {
    let lastError = null;
    let successfulEmptyResponse = null;

    for (const provider of DNS_PROVIDERS) {
        try {
            const url =
                `${provider.url}?name=${encodeURIComponent(domain)}&type=${type}`;

            const response = await fetch(url, {
                headers: provider.name === "Cloudflare DNS"
                    ? { Accept: "application/dns-json" }
                    : {}
            });

            if (!response.ok) {
                throw new Error(`${provider.name} returned HTTP ${response.status}`);
            }

            const data = await response.json();

            if (data.Status === 3) {
                successfulEmptyResponse = data;
                continue;
            }

            if (data.Status !== 0) {
                throw new Error(`${provider.name} DNS status: ${data.Status}`);
            }

            const expectedType = DNS_TYPES[type];

            const answers = (data.Answer || []).filter(record =>
                record.type === expectedType
            );

            if (answers.length > 0) {
                return answers;
            }

            successfulEmptyResponse = data;

        } catch (error) {
            lastError = error;
        }
    }

    // Both DNS providers responded, but neither found the requested record.
    if (successfulEmptyResponse) {
        return [];
    }

    // Both providers failed.
    throw new Error(
        lastError
            ? `DNS lookup failed: ${lastError.message}`
            : "DNS services are currently unavailable."
    );
}

// IP organization lookup
async function getIPOrganization(ip) {
    try {
        const response = await fetch(
            `${IP_RDAP_API}${encodeURIComponent(ip)}`
        );

        if (!response.ok) {
            return "Organization unavailable";
        }

        const data = await response.json();

        if (data.name) {
            return data.name;
        }

        if (data.entities) {
            for (const entity of data.entities) {
                const vcard = entity.vcardArray?.[1];

                if (!vcard) continue;

                const org = vcard.find(item => item[0] === "org");

                if (org && org[3]) {
                    return Array.isArray(org[3])
                        ? org[3].join(" ")
                        : org[3];
                }
            }
        }

        return "Organization unavailable";

    } catch {
        return "Organization unavailable";
    }
}

// Display record
function addRecord(container, value, detail = "") {
    const item = document.createElement("div");
    item.className = "record-item";

    const recordValue = document.createElement("div");
    recordValue.className = "record-value";
    recordValue.textContent = value;

    item.appendChild(recordValue);

    if (detail) {
        const recordDetail = document.createElement("div");
        recordDetail.className = "record-detail";
        recordDetail.textContent = detail;

        item.appendChild(recordDetail);
    }

    container.appendChild(item);
}

// Display empty message
function showEmpty(container, message = "No records found.") {
    const empty = document.createElement("div");
    empty.className = "empty-record";
    empty.textContent = message;

    container.appendChild(empty);
}

// Clear results
function clearResults() {
    const containers = [
        "nameservers",
        "aRecords",
        "aaaaRecords",
        "mxRecords",
        "txtRecords"
    ];

    containers.forEach(id => {
        document.getElementById(id).innerHTML = "";
    });

    results.classList.add("hidden");
    errorBox.classList.add("hidden");

    latestResultsText = "";
}

// Loading state
function setLoading(isLoading) {
    lookupBtn.disabled = isLoading;

    buttonText.textContent = isLoading
        ? "Searching..."
        : "Lookup";

    spinner.classList.toggle("hidden", !isLoading);
}

// Name Servers
async function processNameServers(domain) {
    const container = document.getElementById("nameservers");

    try {
        const records = await getDNSRecords(domain, "NS");

        if (!records.length) {
            showEmpty(container);
            return;
        }

        records.forEach(record => {
            addRecord(container, record.data);
        });

    } catch (error) {
        showEmpty(container, "Unable to retrieve name servers.");
    }
}

// A Records
async function processARecords(domain) {
    const container = document.getElementById("aRecords");

    try {
        const records = await getDNSRecords(domain, "A");

        if (!records.length) {
            showEmpty(container);
            return;
        }

        const uniqueIPs = [...new Set(
            records.map(record => record.data)
        )];

        const ipResults = await Promise.all(
            uniqueIPs.map(async ip => ({
                ip,
                organization: await getIPOrganization(ip)
            }))
        );

        ipResults.forEach(item => {
            addRecord(
                container,
                item.ip,
                `Organization: ${item.organization}`
            );
        });

    } catch (error) {
        showEmpty(container, "Unable to retrieve A records.");
    }
}

// AAAA Records
async function processAAAARecords(domain) {
    const container = document.getElementById("aaaaRecords");

    try {
        const records = await getDNSRecords(domain, "AAAA");

        if (!records.length) {
            showEmpty(container);
            return;
        }

        const uniqueIPs = [...new Set(
            records.map(record => record.data)
        )];

        uniqueIPs.forEach(ip => {
            addRecord(container, ip);
        });

    } catch (error) {
        showEmpty(container, "Unable to retrieve AAAA records.");
    }
}

// Resolve MX hostname into IP addresses
async function resolveMXHost(hostname) {
    const cleanHostname = hostname.replace(/\.$/, "");

    const [aRecords, aaaaRecords] = await Promise.all([
        getDNSRecords(cleanHostname, "A").catch(() => []),
        getDNSRecords(cleanHostname, "AAAA").catch(() => [])
    ]);

    const ipv4 = aRecords.map(record => record.data);
    const ipv6 = aaaaRecords.map(record => record.data);

    return [...new Set([...ipv4, ...ipv6])];
}

// MX Records
async function processMXRecords(domain) {
    const container = document.getElementById("mxRecords");

    try {
        const records = await getDNSRecords(domain, "MX");

        if (!records.length) {
            showEmpty(container, "No MX records configured for this domain.");
            return;
        }

        const mxRecords = records
            .map(record => {
                const match = record.data.trim().match(/^(\d+)\s+(.+)$/);

                if (!match) return null;

                return {
                    priority: Number(match[1]),
                    hostname: match[2].replace(/\.$/, "")
                };
            })
            .filter(Boolean)
            .sort((a, b) => a.priority - b.priority);

        for (const mx of mxRecords) {
            const ips = await resolveMXHost(mx.hostname);

            const ipDetails = await Promise.all(
                ips.map(async ip => {
                    const organization = await getIPOrganization(ip);
                    return `${ip} --- ${organization}`;
                })
            );

            const detail = ipDetails.length
                ? ipDetails.join("\n")
                : "No IP addresses could be resolved for this mail server.";

            addRecord(
                container,
                `${mx.priority}    ${mx.hostname}.`,
                detail
            );
        }

        if (!mxRecords.length) {
            showEmpty(container, "No valid MX records returned.");
        }

    } catch (error) {
        showEmpty(container, "MX lookup failed. Please try again.");
    }
}

// TXT Records
async function processTXTRecords(domain) {
    const container = document.getElementById("txtRecords");

    try {
        const records = await getDNSRecords(domain, "TXT");

        if (!records.length) {
            showEmpty(container, "No TXT records configured for this domain.");
            return;
        }

        records.forEach(record => {
            addRecord(container, record.data);
        });

    } catch (error) {
        showEmpty(container, "TXT lookup failed. Please try again.");
    }
}

// Build copyable results
function buildCopyText(domain, queryDate) {
    const sections = [
        ["Name Servers", "nameservers"],
        ["A Records", "aRecords"],
        ["AAAA Records", "aaaaRecords"],
        ["MX Records", "mxRecords"],
        ["TXT Records", "txtRecords"]
    ];

    let output = `Domain: ${domain}\nQuery Time: ${queryDate}\n\n`;

    sections.forEach(([title, id]) => {
        const container = document.getElementById(id);

        output += `${title}\n`;

        const items = container.querySelectorAll(".record-item");

        if (!items.length) {
            output += "No records found.\n";
        } else {
            items.forEach(item => {
                const value = item.querySelector(".record-value")?.textContent || "";
                const detail = item.querySelector(".record-detail")?.textContent || "";

                output += `${value}\n`;

                if (detail) {
                    output += `${detail}\n`;
                }
            });
        }

        output += "\n";
    });

    return output;
}

// Main lookup
lookupForm.addEventListener("submit", async event => {
    event.preventDefault();

    clearResults();

    const domain = normalizeDomain(domainInput.value);

    if (!isValidDomain(domain)) {
        errorBox.textContent = "Please enter a valid domain name.";
        errorBox.classList.remove("hidden");
        return;
    }

    setLoading(true);

    try {
        const queryDate = new Date().toLocaleString();

        document.getElementById("resultDomain").textContent = domain;
        document.getElementById("queryTime").textContent =
            `Queried on: ${queryDate}`;

        results.classList.remove("hidden");

        await Promise.all([
            processNameServers(domain),
            processARecords(domain),
            processAAAARecords(domain),
            processMXRecords(domain),
            processTXTRecords(domain)
        ]);

        latestResultsText = buildCopyText(domain, queryDate);

    } catch (error) {
        errorBox.textContent =
            "Something went wrong while retrieving domain information.";

        errorBox.classList.remove("hidden");

    } finally {
        setLoading(false);
    }
});

// Copy results
copyBtn.addEventListener("click", async () => {
    if (!latestResultsText) return;

    try {
        await navigator.clipboard.writeText(latestResultsText);

        copyBtn.textContent = "Copied!";

        setTimeout(() => {
            copyBtn.textContent = "Copy Results";
        }, 2000);

    } catch (error) {
        copyBtn.textContent = "Copy failed";
    }
});
