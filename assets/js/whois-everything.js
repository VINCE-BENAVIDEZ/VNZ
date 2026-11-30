/* =========================================================
   WHOIS EVERYTHING — combined DNS + WHOIS (RDAP) lookup
   Buttons:  wanttopack  -> left column only
             whois       -> middle column only
             search everything (or Enter) -> both columns
   ========================================================= */

const DNS_PROVIDERS = [
    { name: "Google DNS", url: "https://dns.google/resolve" },
    { name: "Cloudflare DNS", url: "https://cloudflare-dns.com/dns-query" }
];
const DNS_TYPES = { A: 1, NS: 2, MX: 15, TXT: 16, AAAA: 28 };

const RDAP_DOMAIN_API = "https://rdap.org/domain/";

// rdap.org only knows the registration servers that are listed with IANA, and a few endings (like .io)
// are missing from that list even though their registry runs a working RDAP server.
// For those endings we ask the registry's server directly.
const DIRECT_RDAP_SERVERS = {
    io: "https://rdap.identitydigital.services/rdap/domain/",
    ac: "https://rdap.identitydigital.services/rdap/domain/",
    ag: "https://rdap.identitydigital.services/rdap/domain/",
    bz: "https://rdap.identitydigital.services/rdap/domain/",
    gi: "https://rdap.identitydigital.services/rdap/domain/",
    lc: "https://rdap.identitydigital.services/rdap/domain/",
    me: "https://rdap.identitydigital.services/rdap/domain/",
    mn: "https://rdap.identitydigital.services/rdap/domain/",
    sc: "https://rdap.identitydigital.services/rdap/domain/",
    sh: "https://rdap.identitydigital.services/rdap/domain/",
    vc: "https://rdap.identitydigital.services/rdap/domain/"
};
const RDAP_IP_API = "https://rdap.org/ip/";

const lookupForm = document.getElementById("lookupForm");
const domainInput = document.getElementById("domainInput");
const messageBox = document.getElementById("message");
const actionButtons = [...document.querySelectorAll(".we-actions [data-mode]")];

const wantBody = document.getElementById("wantBody");
const whoisBody = document.getElementById("whoisBody");

const EMPTY = "—";

/* ---------- what each result column shows ---------- */
const WANT_SCHEMA = [
    { type: "row", key: "domain", label: "Domain Name" },
    { type: "row", key: "registrar", label: "Registrar" },
    { type: "row", key: "created", label: "Creation Date" },
    { type: "row", key: "registryExpiry", label: "Registry Expiry Date" },
    { type: "row", key: "status", label: "Domain Status" },
    { type: "row", key: "reseller", label: "Reseller" },
    { type: "row", key: "registrarExpiry", label: "Registrar Expiry Date" },
    { type: "list", key: "ns", label: "Name Servers", numbered: true, slots: 4 },
    { type: "list", key: "a", label: "A Record" },
    { type: "list", key: "mx", label: "MX Record" },
    { type: "list", key: "aaaa", label: "AAAA Record" },
    { type: "list", key: "txt", label: "TXT Records" }
];

const WHOIS_SCHEMA = [
    { type: "row", key: "domain", label: "Domain" },
    { type: "row", key: "registrar", label: "Registrar" },
    { type: "row", key: "registeredOn", label: "Registered On" },
    { type: "row", key: "expiresOn", label: "Expires On" },
    { type: "row", key: "status", label: "Status" },
    { type: "row", key: "updatedOn", label: "Updated On" },
    { type: "list", key: "ns", label: "Name Servers", numbered: true, slots: 4 },
    { type: "heading", label: "Registrar Information" },
    { type: "row", key: "iana", label: "IANA ID" },
    { type: "row", key: "abuseEmail", label: "Abuse Email" },
    { type: "row", key: "abusePhone", label: "Abuse Phone" },
    { type: "heading", label: "Registrant Contact" },
    { type: "row", key: "country", label: "Country" },
    { type: "row", key: "email", label: "Email" }
];

/* fields that mean the same thing in both columns: [wanttopack key, whois key].
   They are lined up side by side so the two cards can be compared row by row. */
const MATCHING_FIELDS = [
    ["domain", "domain"],
    ["registrar", "registrar"],
    ["created", "registeredOn"],
    ["registryExpiry", "expiresOn"],
    ["status", "status"],
    ["ns", "ns"]
];

/* ---------- drawing the columns ---------- */
function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}

function buildColumn(container, schema) {
    container.innerHTML = "";

    schema.forEach(field => {
        if (field.type === "heading") {
            container.appendChild(el("div", "info-heading mono", field.label));
            return;
        }

        if (field.type === "row") {
            const row = el("div", "info-row");
            row.appendChild(el("span", "info-label mono", `${field.label}:`));
            const value = el("span", "info-value", EMPTY);
            value.dataset.key = field.key;
            row.appendChild(value);
            container.appendChild(row);
            return;
        }

        const group = el("div", "info-group");
        group.appendChild(el("div", "info-label mono", `${field.label}:`));
        const list = el("ol", field.numbered ? "info-list numbered" : "info-list");
        list.dataset.list = field.key;
        group.appendChild(list);
        container.appendChild(group);
        fillList(container, schema, field.key, []);
    });
}

function setRow(container, key, value) {
    const node = container.querySelector(`[data-key="${key}"]`);
    if (node) node.textContent = value || EMPTY;
}

// items: [{ main: "text", lines: ["more text", ...] }]
function fillList(container, schema, key, items, placeholder = EMPTY) {
    const field = schema.find(item => item.key === key);
    const list = container.querySelector(`[data-list="${key}"]`);
    if (!list || !field) return;

    list.innerHTML = "";

    const rows = items.slice();
    if (field.slots) {
        while (rows.length < field.slots) rows.push({ main: EMPTY, lines: [] });
    }
    if (!rows.length) rows.push({ main: placeholder, lines: [] });

    rows.forEach(item => {
        const li = el("li", "info-item");
        li.appendChild(el("span", "item-main mono", item.main));
        (item.lines || []).forEach(line => li.appendChild(el("span", "item-line", line)));
        list.appendChild(li);
    });
}

function setLoading(container, schema) {
    schema.forEach(field => {
        if (field.type === "row") setRow(container, field.key, "Loading…");
        if (field.type === "list") fillList(container, schema, field.key, [], "Loading…");
    });
}

function showMessage(text, type) {
    messageBox.textContent = text;
    messageBox.className = `message ${type}`;
}

function hideMessage() {
    messageBox.className = "message hidden";
}

function setBusy(isBusy) {
    actionButtons.forEach(button => { button.disabled = isBusy; });
}

/* ---------- domain checks ---------- */
// Common two-part endings (like .co.uk or .com.ph), where the registered name is one label further left.
const MULTI_PART_SUFFIXES = new Set([
    "co.uk", "org.uk", "me.uk", "ltd.uk", "plc.uk", "net.uk", "ac.uk", "gov.uk", "sch.uk",
    "com.au", "net.au", "org.au", "edu.au", "gov.au", "asn.au", "id.au",
    "co.nz", "net.nz", "org.nz", "govt.nz", "ac.nz", "school.nz",
    "co.jp", "ne.jp", "or.jp", "ac.jp", "go.jp", "ad.jp",
    "co.in", "net.in", "org.in", "ac.in", "gov.in", "firm.in", "gen.in", "ind.in", "res.in", "edu.in",
    "com.ph", "net.ph", "org.ph", "gov.ph", "edu.ph", "ngo.ph", "mil.ph", "i.ph",
    "com.sg", "net.sg", "org.sg", "gov.sg", "edu.sg", "per.sg",
    "com.my", "net.my", "org.my", "gov.my", "edu.my", "my.id",
    "com.hk", "net.hk", "org.hk", "gov.hk", "edu.hk", "idv.hk",
    "com.cn", "net.cn", "org.cn", "gov.cn", "edu.cn", "ac.cn",
    "com.tw", "net.tw", "org.tw", "gov.tw", "edu.tw", "idv.tw",
    "co.kr", "or.kr", "ne.kr", "go.kr", "ac.kr", "re.kr",
    "co.id", "or.id", "go.id", "ac.id", "web.id", "sch.id",
    "co.th", "or.th", "go.th", "ac.th", "in.th", "net.th",
    "com.vn", "net.vn", "org.vn", "gov.vn", "edu.vn",
    "com.pk", "net.pk", "org.pk", "gov.pk", "edu.pk",
    "com.bd", "net.bd", "org.bd", "gov.bd", "edu.bd",
    "com.br", "net.br", "org.br", "gov.br", "edu.br", "art.br", "eti.br",
    "com.mx", "net.mx", "org.mx", "gob.mx", "edu.mx",
    "com.ar", "net.ar", "org.ar", "gob.ar", "edu.ar",
    "com.co", "net.co", "org.co", "gov.co", "edu.co",
    "com.pe", "net.pe", "org.pe", "gob.pe", "edu.pe",
    "com.ve", "com.ec", "com.uy", "com.py", "com.bo",
    "com.tr", "net.tr", "org.tr", "gov.tr", "edu.tr",
    "co.za", "net.za", "org.za", "gov.za", "ac.za", "web.za",
    "com.ng", "org.ng", "gov.ng", "edu.ng", "com.gh", "com.eg", "com.sa", "com.qa", "com.kw", "co.ke", "co.tz", "co.ug", "co.zw",
    "co.il", "org.il", "ac.il", "gov.il", "co.ae",
    "com.ua", "com.pl", "com.ro", "com.ru", "com.gr", "com.pt", "com.es", "com.cy", "com.mt",
    "com.lk", "com.np", "com.mm", "com.kh", "com.la", "com.bn", "com.mo", "com.fj", "com.pg"
]);

// Takes whatever was typed (a link, a domain, a subdomain...) and returns only the host name.
function extractHostname(value) {
    let host = value.trim().toLowerCase();

    host = host.replace(/^[a-z][a-z0-9+.-]*:\/\//, "");  // https://  ftp://  etc.
    host = host.replace(/^\/\//, "");                      // protocol-less links  //example.com
    host = host.split(/[\/?#]/)[0];                        // drop the path, ?query and #section
    host = host.split("@").pop();                          // drop user:password@
    host = host.replace(/:\d*$/, "");                      // drop :port

    return host.replace(/\.+$/, "");
}

// Keeps only the main domain: vince.benavidezz.com -> benavidezz.com, www.example.co.uk -> example.co.uk
function getRootDomain(host) {
    if (/^\d+(\.\d+){3}$/.test(host)) return host; // an IP address is not a domain; leave it so it gets rejected

    const labels = host.split(".").filter(Boolean);

    if (labels.length <= 2) return labels.join(".");

    const lastTwo = labels.slice(-2).join(".");

    return MULTI_PART_SUFFIXES.has(lastTwo)
        ? labels.slice(-3).join(".")
        : lastTwo;
}

function normalizeDomain(value) {
    return getRootDomain(extractHostname(value));
}

function isValidDomain(domain) {
    if (!domain || domain.length > 253 || !domain.includes(".")) return false;

    if (/^\d+$/.test(domain.split(".").pop())) return false; // numeric endings (IP addresses) are not domains

    return domain.split(".").every(label =>
        label.length >= 1 &&
        label.length <= 63 &&
        /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(label)
    );
}

/* ---------- DNS (Google, then Cloudflare as backup) ---------- */
async function getDNSRecords(domain, type) {
    let lastError = null;
    let gotEmptyAnswer = false;

    for (const provider of DNS_PROVIDERS) {
        try {
            const url = `${provider.url}?name=${encodeURIComponent(domain)}&type=${type}`;
            const response = await fetch(url, {
                headers: provider.name === "Cloudflare DNS"
                    ? { Accept: "application/dns-json" }
                    : {}
            });

            if (!response.ok) throw new Error(`${provider.name} returned HTTP ${response.status}`);

            const data = await response.json();

            if (data.Status === 3) { gotEmptyAnswer = true; continue; }
            if (data.Status !== 0) throw new Error(`${provider.name} DNS status: ${data.Status}`);

            const answers = (data.Answer || []).filter(record => record.type === DNS_TYPES[type]);
            if (answers.length) return answers;

            gotEmptyAnswer = true;
        } catch (error) {
            lastError = error;
        }
    }

    if (gotEmptyAnswer) return [];

    throw new Error(lastError ? `DNS lookup failed: ${lastError.message}` : "DNS services are unavailable.");
}

/* ---------- company name for an IP address ---------- */
const ipOrgCache = new Map();

function getIPOrganization(ip) {
    if (!ipOrgCache.has(ip)) {
        ipOrgCache.set(ip, fetchIPOrganization(ip));
    }
    return ipOrgCache.get(ip);
}

async function fetchIPOrganization(ip) {
    try {
        const response = await fetch(`${RDAP_IP_API}${encodeURIComponent(ip)}`);
        if (!response.ok) return "Company unavailable";

        const data = await response.json();
        if (data.name) return data.name;

        for (const entity of data.entities || []) {
            const org = entity.vcardArray?.[1]?.find(item => item[0] === "org");
            if (org && org[3]) return Array.isArray(org[3]) ? org[3].join(" ") : org[3];
        }
        return "Company unavailable";
    } catch {
        return "Company unavailable";
    }
}

/* ---------- registration data (RDAP) ---------- */
async function fetchRDAP(domain) {
    const name = encodeURIComponent(domain);
    const ending = domain.split(".").pop();

    // Endings missing from IANA's list go to their registry first; everything else uses rdap.org.
    const urls = [];
    if (DIRECT_RDAP_SERVERS[ending]) urls.push(`${DIRECT_RDAP_SERVERS[ending]}${name}`);
    urls.push(`${RDAP_DOMAIN_API}${name}`);

    let lastStatus = 0;

    for (const url of urls) {
        try {
            const response = await fetch(url, { headers: { Accept: "application/rdap+json" } });

            if (response.ok) return await response.json();

            lastStatus = response.status;
            if (response.status === 429) break;
        } catch {
            // network or browser-permission problem with this server: try the next one
        }
    }

    if (lastStatus === 429) throw new Error("Too many requests. Please try again later.");
    if (lastStatus === 404 || lastStatus === 0) {
        throw new Error(
            `Registration information could not be loaded for this domain. The .${ending} registry may not share public RDAP data — open the whois Reference link to check.`
        );
    }
    throw new Error(`Registration lookup failed. Server returned ${lastStatus}.`);
}

function formatDate(value) {
    if (!value) return "";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    return date.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });
}

function getEventDate(data, ...actions) {
    for (const action of actions) {
        const event = (data.events || []).find(item => item.eventAction === action);
        if (event && event.eventDate) return formatDate(event.eventDate);
    }
    return "";
}

// Finds an entity by role anywhere in the RDAP record (including nested ones).
function findEntity(entities, role) {
    for (const entity of entities || []) {
        if ((entity.roles || []).includes(role)) return entity;
        const nested = findEntity(entity.entities, role);
        if (nested) return nested;
    }
    return null;
}

function vcardField(entity, field) {
    const item = entity?.vcardArray?.[1]?.find(row => row[0] === field);
    return item ? item[3] : "";
}

function entityName(entity) {
    if (!entity) return "";
    return vcardField(entity, "fn") || vcardField(entity, "org") || entity.handle || "";
}

function getNameServers(data) {
    return (data.nameservers || [])
        .map(server => (server.ldhName || server.unicodeName || "").toLowerCase())
        .filter(Boolean);
}

function cleanPhone(value) {
    return String(value || "").replace(/^tel:/i, "");
}

function getCountry(entity) {
    const adr = entity?.vcardArray?.[1]?.find(row => row[0] === "adr");
    if (!adr) return "";

    const parts = Array.isArray(adr[3]) ? adr[3] : [];
    const country = parts[parts.length - 1];
    if (country) return country;

    return adr[1]?.cc || "";
}

/* ---------- left column: wanttopack ---------- */
async function fillWanttopack(domain, rdapPromise) {
    const rdapJob = rdapPromise.then(data => {
        const registrar = findEntity(data.entities, "registrar");
        const reseller = findEntity(data.entities, "reseller");
        const nameServers = getNameServers(data);

        setRow(wantBody, "domain", (data.ldhName || domain).toLowerCase());
        setRow(wantBody, "registrar", entityName(registrar));
        setRow(wantBody, "reseller", entityName(reseller));
        setRow(wantBody, "status", (data.status || []).join(", "));
        setRow(wantBody, "created", getEventDate(data, "registration"));
        setRow(wantBody, "registryExpiry", getEventDate(data, "expiration"));
        setRow(wantBody, "registrarExpiry", getEventDate(data, "registrar expiration"));

        return nameServers;
    }).catch(() => {
        setRow(wantBody, "domain", domain);
        ["registrar", "reseller", "status", "created", "registryExpiry", "registrarExpiry"]
            .forEach(key => setRow(wantBody, key, "Unavailable"));
        return [];
    });

    const nameServerJob = rdapJob.then(async rdapServers => {
        let servers = rdapServers;

        if (!servers.length) {
            try {
                const records = await getDNSRecords(domain, "NS");
                servers = records.map(record => record.data.replace(/\.$/, "").toLowerCase());
            } catch { /* keep empty */ }
        }

        fillList(wantBody, WANT_SCHEMA, "ns", [...new Set(servers)].map(name => ({ main: name, lines: [] })));
    });

    const ipJob = async (type, key) => {
        try {
            const records = await getDNSRecords(domain, type);
            const ips = [...new Set(records.map(record => record.data))];

            const items = await Promise.all(ips.map(async ip => ({
                main: ip,
                lines: [await getIPOrganization(ip)]
            })));

            fillList(wantBody, WANT_SCHEMA, key, items, "No records found.");
        } catch {
            fillList(wantBody, WANT_SCHEMA, key, [], "Unable to retrieve.");
        }
    };

    const mxJob = async () => {
        try {
            const records = await getDNSRecords(domain, "MX");

            const mxHosts = records
                .map(record => {
                    const match = record.data.trim().match(/^(\d+)\s+(.+)$/);
                    return match ? { priority: Number(match[1]), host: match[2].replace(/\.$/, "") } : null;
                })
                .filter(Boolean)
                .sort((a, b) => a.priority - b.priority);

            const items = await Promise.all(mxHosts.map(async mx => {
                const [v4, v6] = await Promise.all([
                    getDNSRecords(mx.host, "A").catch(() => []),
                    getDNSRecords(mx.host, "AAAA").catch(() => [])
                ]);

                const ips = [...new Set([...v4, ...v6].map(record => record.data))];
                const lines = await Promise.all(ips.map(async ip => `${ip} — ${await getIPOrganization(ip)}`));

                return {
                    main: `${mx.priority}  ${mx.host}`,
                    lines: lines.length ? lines : ["No IP address could be resolved."]
                };
            }));

            fillList(wantBody, WANT_SCHEMA, "mx", items, "No MX records configured.");
        } catch {
            fillList(wantBody, WANT_SCHEMA, "mx", [], "Unable to retrieve.");
        }
    };

    const txtJob = async () => {
        try {
            const records = await getDNSRecords(domain, "TXT");
            const items = records.map(record => ({ main: record.data.replace(/^"|"$/g, ""), lines: [] }));
            fillList(wantBody, WANT_SCHEMA, "txt", items, "No TXT records configured.");
        } catch {
            fillList(wantBody, WANT_SCHEMA, "txt", [], "Unable to retrieve.");
        }
    };

    await Promise.all([
        nameServerJob,
        ipJob("A", "a"),
        ipJob("AAAA", "aaaa"),
        mxJob(),
        txtJob()
    ]);
}

/* ---------- middle column: whois ---------- */
async function fillWhois(domain, rdapPromise) {
    try {
        const data = await rdapPromise;

        const registrar = findEntity(data.entities, "registrar");
        const registrant = findEntity(data.entities, "registrant");
        const abuse = findEntity(registrar?.entities, "abuse") || findEntity(data.entities, "abuse");
        const ianaId = (registrar?.publicIds || []).find(id => /iana/i.test(id.type || ""))?.identifier;
        const privacyNote = "Hidden for privacy";

        setRow(whoisBody, "domain", (data.ldhName || domain).toLowerCase());
        setRow(whoisBody, "registeredOn", getEventDate(data, "registration"));
        setRow(whoisBody, "expiresOn", getEventDate(data, "expiration"));
        setRow(whoisBody, "updatedOn", getEventDate(data, "last changed"));
        setRow(whoisBody, "status", (data.status || []).join(", "));

        fillList(whoisBody, WHOIS_SCHEMA, "ns", getNameServers(data).map(name => ({ main: name, lines: [] })));

        setRow(whoisBody, "registrar", entityName(registrar));
        setRow(whoisBody, "iana", ianaId);
        setRow(whoisBody, "abuseEmail", vcardField(abuse, "email"));
        setRow(whoisBody, "abusePhone", cleanPhone(vcardField(abuse, "tel")));

        setRow(whoisBody, "country", getCountry(registrant) || (registrant ? privacyNote : ""));
        setRow(whoisBody, "email", vcardField(registrant, "email") || (registrant ? privacyNote : ""));
    } catch {
        setRow(whoisBody, "domain", domain);
        WHOIS_SCHEMA.forEach(field => {
            if (field.type === "row" && field.key !== "domain") setRow(whoisBody, field.key, "Unavailable");
        });
        fillList(whoisBody, WHOIS_SCHEMA, "ns", [], "Unavailable");
    }
}

/* ---------- reference links (shown under each column title) ---------- */
function setReference(id, url) {
    const holder = document.getElementById(id);
    holder.textContent = "";

    if (!url) {
        holder.textContent = EMPTY;
        return;
    }

    const link = document.createElement("a");
    link.href = url;
    link.target = "_blank";                 // opens in a new tab
    link.rel = "noopener noreferrer";
    link.textContent = url.length > 30 ? `${url.slice(0, 30)}…` : url; // only the first 30 characters are shown
    link.setAttribute("aria-label", `Open reference page in a new tab: ${url}`);
    holder.appendChild(link);
}

function wanttopackReference(domain) {
    return `https://wanttopack.com/cgi-bin/dip.zyx?domain=${encodeURIComponent(domain)}&nscr=N`;
}

function whoisReference(domain) {
    return `https://www.whois.com/whois/${encodeURIComponent(domain)}`;
}

/* ---------- line up matching fields of the wanttopack and whois cards ---------- */
function fieldBlock(container, key) {
    const node = container.querySelector(`[data-key="${key}"]`) || container.querySelector(`[data-list="${key}"]`);
    return node ? node.parentElement : null;
}

function alignMatchingFields() {
    // reset the spacing added by the last run
    [wantBody, whoisBody].forEach(body => {
        [...body.children].forEach(child => {
            child.style.marginTop = "";
            child.style.minHeight = "";
        });
    });

    // only when both cards are on screen (on narrow screens one card is shown at a time)
    if (!wantBody.offsetParent || !whoisBody.offsetParent) return;

    MATCHING_FIELDS.forEach(([wantKey, whoisKey]) => {
        const a = fieldBlock(wantBody, wantKey);
        const b = fieldBlock(whoisBody, whoisKey);
        if (!a || !b) return;

        // same top: push the higher one down (together with the fields sharing its row)
        const topA = a.getBoundingClientRect().top;
        const topB = b.getBoundingClientRect().top;
        const gap = Math.abs(topA - topB);

        if (gap > 0.5) {
            const lower = topA < topB ? a : b;
            const body = lower.parentElement;
            const lowerTop = lower.getBoundingClientRect().top;
            [...body.children]
                .filter(child => Math.abs(child.getBoundingClientRect().top - lowerTop) < 1)
                .forEach(child => { child.style.marginTop = `${gap}px`; });
        }

        // same height: stretch the shorter one, so the lines under them match too
        const heightA = a.getBoundingClientRect().height;
        const heightB = b.getBoundingClientRect().height;
        if (Math.abs(heightA - heightB) > 0.5) {
            const shorter = heightA < heightB ? a : b;
            shorter.style.boxSizing = "border-box";
            shorter.style.minHeight = `${Math.max(heightA, heightB)}px`;
        }
    });
}

let alignQueued = false;
function queueAlign() {
    if (alignQueued) return;
    alignQueued = true;
    requestAnimationFrame(() => {
        alignQueued = false;
        alignMatchingFields();
    });
}

new MutationObserver(queueAlign).observe(wantBody, { childList: true, subtree: true, characterData: true });
new MutationObserver(queueAlign).observe(whoisBody, { childList: true, subtree: true, characterData: true });
if (window.ResizeObserver) new ResizeObserver(queueAlign).observe(document.querySelector(".we-grid"));
window.addEventListener("resize", queueAlign);
if (document.fonts && document.fonts.ready) document.fonts.ready.then(queueAlign);

/* ---------- scroll down so the results start at the top of the screen ---------- */
function scrollToResults() {
    const tabs = document.querySelector(".we-tabs");
    const grid = document.querySelector(".we-grid");
    // on narrow screens the tabs sit right above the one visible card; otherwise the result columns start here
    const target = tabs && getComputedStyle(tabs).display !== "none" ? tabs : grid;
    if (!target) return;

    // how far from the top of the screen the result titles stop (smaller number = scrolls further down)
    const offset = 16;
    const distance = () => target.getBoundingClientRect().top - offset;

    const startDistance = distance();

    // 1) smooth scroll (works whichever element the page scrolls with: window, html or body)
    target.style.scrollMarginTop = `${offset}px`;
    target.scrollIntoView({ behavior: "smooth", block: "start" });

    // 2) only if nothing moved at all (the site blocked the smooth scroll), jump there directly
    window.setTimeout(() => {
        if (Math.abs(distance()) < 8 || Math.abs(distance() - startDistance) > 2) return;
        const top = distance();
        window.scrollBy(0, top);
        [document.scrollingElement, document.documentElement, document.body].forEach(node => {
            if (node && Math.abs(distance()) >= 8) node.scrollTop += distance();
        });
    }, 700);
}

/* ---------- running a search ---------- */
async function runSearch(mode) {
    const domain = normalizeDomain(domainInput.value);

    if (!isValidDomain(domain)) {
        showMessage("Please enter a valid domain name.", "error");
        return;
    }

    domainInput.value = domain;
    showPanel(mode === "whois" ? "whois" : "want");
    setBusy(true);
    showMessage("Searching domain information...", "loading");

    buildColumn(wantBody, WANT_SCHEMA);
    buildColumn(whoisBody, WHOIS_SCHEMA);

    const useWant = mode !== "whois";
    const useWhois = mode !== "wanttopack";

    setReference("wantRef", useWant ? wanttopackReference(domain) : "");
    setReference("whoisRef", useWhois ? whoisReference(domain) : "");

    if (useWant) setLoading(wantBody, WANT_SCHEMA);
    if (useWhois) setLoading(whoisBody, WHOIS_SCHEMA);

    scrollToResults();

    // One registration lookup is shared by both columns.
    const rdapPromise = fetchRDAP(domain);
    let rdapError = null;
    rdapPromise.catch(error => { rdapError = error; });

    try {
        await Promise.all([
            useWant ? fillWanttopack(domain, rdapPromise) : null,
            useWhois ? fillWhois(domain, rdapPromise) : null
        ]);

        if (rdapError) {
            showMessage(rdapError.message || "Unable to retrieve registration information.", "error");
        } else {
            hideMessage();
        }
    } catch {
        showMessage("Something went wrong while retrieving domain information.", "error");
    } finally {
        setBusy(false);
    }
}

/* ---------- narrow screens: one card at a time (tabs) ---------- */
const tabButtons = [...document.querySelectorAll(".we-tabs [data-panel]")];
const panels = [...document.querySelectorAll(".we-col[data-panel]")];

function showPanel(name) {
    tabButtons.forEach(tab => {
        const active = tab.dataset.panel === name;
        tab.classList.toggle("active", active);
        tab.setAttribute("aria-selected", String(active));
    });
    panels.forEach(panel => panel.classList.toggle("is-active", panel.dataset.panel === name));
    queueAlign();
}

tabButtons.forEach(tab => tab.addEventListener("click", () => showPanel(tab.dataset.panel)));

lookupForm.addEventListener("submit", event => {
    event.preventDefault();
    runSearch("everything");
});

actionButtons.forEach(button => {
    if (button.type === "submit") return; // handled by the form submit above
    button.addEventListener("click", () => {
        if (!lookupForm.reportValidity()) return;
        runSearch(button.dataset.mode);
    });
});

buildColumn(wantBody, WANT_SCHEMA);
buildColumn(whoisBody, WHOIS_SCHEMA);

/* ---------- theme switch: the V.R.U.A artwork toggles dark / light mode ---------- */
const themeSwitch = document.getElementById("themeSwitch");
const themeColorMeta = document.getElementById("themeColorMeta");
const rootElement = document.documentElement;

function applyTheme(theme) {
    const isLight = theme === "light";

    if (isLight) rootElement.setAttribute("data-theme", "light");
    else rootElement.removeAttribute("data-theme");

    themeSwitch.setAttribute("aria-checked", String(isLight));
    themeSwitch.setAttribute("aria-label", "Light mode");
    themeSwitch.title = isLight ? "Switch to dark mode" : "Switch to light mode";
    if (themeColorMeta) themeColorMeta.setAttribute("content", isLight ? "#f1f3fa" : "#080a0f");
}

applyTheme(rootElement.getAttribute("data-theme") === "light" ? "light" : "dark");

themeSwitch.addEventListener("click", () => {
    const next = rootElement.getAttribute("data-theme") === "light" ? "dark" : "light";

    rootElement.classList.add("theme-fade");
    applyTheme(next);
    window.setTimeout(() => rootElement.classList.remove("theme-fade"), 450);

    try { localStorage.setItem("theme", next); } catch (error) { /* saving is optional */ }
});

/* ---------- shared site behavior (same as the rest of the site) ---------- */
const menuToggle = document.querySelector("#menuToggle");
const mainNav = document.querySelector("#mainNav");
menuToggle.addEventListener("click", () => {
    const isOpen = mainNav.classList.toggle("open");
    menuToggle.setAttribute("aria-expanded", String(isOpen));
    menuToggle.setAttribute("aria-label", isOpen ? "Close navigation" : "Open navigation");
    menuToggle.innerHTML = isOpen ? '<i data-lucide="x"></i>' : '<i data-lucide="menu"></i>';
    if (window.lucide) lucide.createIcons();
});
mainNav.querySelectorAll("a").forEach(link => link.addEventListener("click", () => {
    mainNav.classList.remove("open");
    menuToggle.setAttribute("aria-expanded", "false");
    menuToggle.innerHTML = '<i data-lucide="menu"></i>';
    if (window.lucide) lucide.createIcons();
}));

window.addEventListener("scroll", () => {
    document.querySelector(".site-header").classList.toggle("scrolled", window.scrollY > 25);
}, { passive: true });

const revealObserver = new IntersectionObserver(entries => {
    entries.forEach(entry => {
        if (entry.isIntersecting) {
            entry.target.classList.add("visible");
            revealObserver.unobserve(entry.target);
        }
    });
}, { threshold: 0.08 });
document.querySelectorAll(".reveal").forEach(element => revealObserver.observe(element));

document.querySelector("#year").textContent = new Date().getFullYear();
if (window.lucide) lucide.createIcons();
