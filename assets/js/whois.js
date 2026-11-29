
const lookupForm = document.getElementById("lookupForm");
const domainInput = document.getElementById("domainInput");
const lookupButton = document.getElementById("lookupButton");

const resultSection = document.getElementById("resultSection");
const resultDomain = document.getElementById("resultDomain");
const domainStatus = document.getElementById("domainStatus");
const resultContent = document.getElementById("resultContent");
const message = document.getElementById("message");

lookupForm.addEventListener("submit", async function (event) {

    event.preventDefault();

    let domain = domainInput.value.trim();

    if (!domain) {
        showMessage("Please enter a domain name.", "error");
        return;
    }

    // Remove protocol and common URL parts
    domain = domain
        .replace(/^https?:\/\//i, "")
        .replace(/^www\./i, "")
        .split("/")[0]
        .split("?")[0]
        .split("#")[0]
        .split(":")[0]
        .toLowerCase();

    // Basic domain validation
    const domainPattern =
        /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;

    if (!domainPattern.test(domain)) {
        showMessage("Please enter a valid domain name.", "error");
        return;
    }

    await lookupDomain(domain);

});


async function lookupDomain(domain) {

    setLoading(true);

    resultSection.classList.add("hidden");
    resultContent.innerHTML = "";

    showMessage("Searching domain information...", "loading");

    try {

        const response = await fetch(
            `https://rdap.org/domain/${encodeURIComponent(domain)}`,
            {
                headers: {
                    "Accept": "application/rdap+json"
                }
            }
        );

        if (!response.ok) {

            if (response.status === 404) {
                throw new Error(
                    "Domain information was not found."
                );
            }

            if (response.status === 429) {
                throw new Error(
                    "Too many requests. Please try again later."
                );
            }

            throw new Error(
                `Lookup failed. Server returned ${response.status}.`
            );
        }

        const data = await response.json();

        displayResults(data);

        hideMessage();

    } catch (error) {

        showMessage(
            error.message ||
            "Unable to retrieve domain information.",
            "error"
        );

    } finally {

        setLoading(false);

    }

}


function displayResults(data) {

    resultSection.classList.remove("hidden");

    resultDomain.textContent =
        data.ldhName || data.unicodeName || "Domain Information";

    const statuses = data.status || [];

    domainStatus.textContent =
        statuses.length > 0
            ? statuses[0].replace(/-/g, " ")
            : "Status unavailable";

    // Get registrar
    let registrar = "Not available";

    if (data.entities) {

        const registrarEntity = data.entities.find(entity =>
            entity.roles &&
            entity.roles.includes("registrar")
        );

        if (registrarEntity) {

            registrar =
                registrarEntity.vcardArray?.[1]?.find(item =>
                    item[0] === "fn"
                )?.[3] ||
                registrarEntity.handle ||
                "Not available";

        }

    }

    // Get dates
    const registrationDate = getEventDate(
        data.events,
        "registration"
    );

    const expirationDate = getEventDate(
        data.events,
        "expiration"
    );

    const updatedDate = getEventDate(
        data.events,
        "last changed"
    );

    // Get nameservers
    const nameservers = data.nameservers
        ? data.nameservers
            .map(ns => ns.ldhName)
            .filter(Boolean)
            .join(", ")
        : "Not available";

    // Display information
    addResult("Domain Name", data.ldhName || domainInput.value);
    addResult("Registrar", registrar);
    addResult("Registration Date", registrationDate);
    addResult("Expiration Date", expirationDate);
    addResult("Last Updated", updatedDate);
    addResult("Domain Status", statuses.join(", ") || "Not available");
    addResult("Nameservers", nameservers);
    addResult("Registry ID", data.handle || "Not available");

}


function getEventDate(events, eventName) {

    if (!events) {
        return "Not available";
    }

    const event = events.find(item =>
        item.eventAction === eventName
    );

    if (!event || !event.eventDate) {
        return "Not available";
    }

    const date = new Date(event.eventDate);

    if (Number.isNaN(date.getTime())) {
        return event.eventDate;
    }

    return date.toLocaleDateString("en-US", {
        year: "numeric",
        month: "long",
        day: "numeric"
    });

}


function addResult(label, value) {

    const item = document.createElement("div");
    item.className = "result-item";

    const labelElement = document.createElement("label");
    labelElement.textContent = label;

    const valueElement = document.createElement("p");
    valueElement.textContent = value || "Not available";

    item.appendChild(labelElement);
    item.appendChild(valueElement);

    resultContent.appendChild(item);

}


function showMessage(text, type) {

    message.textContent = text;
    message.className = `message ${type}`;

}


function hideMessage() {

    message.classList.add("hidden");

}


function setLoading(isLoading) {

    lookupButton.disabled = isLoading;

    lookupButton.textContent = isLoading
        ? "Searching..."
        : "Lookup";

}


