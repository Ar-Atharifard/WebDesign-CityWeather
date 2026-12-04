"use strict";

const searchEndpoint = "https://geocoding-api.open-meteo.com/v1/search";
const forecastEndpoint = "https://api.open-meteo.com/v1/forecast";
const currentFields = "temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code,is_day";
const dailyFields = "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max";
const minute = 60_000;

// Each group pairs WMO codes with a Persian label, a default icon and an optional night icon.
const weatherGroups = [
  [[0], "صاف", "☀️", "🌙"],
  [[1, 2], "کمی ابری", "🌤️", "🌙☁️"],
  [[3], "ابری", "☁️"],
  [[45, 48], "مه", "🌫️"],
  [[51, 53, 55, 56, 57], "نم‌نم باران", "🌦️"],
  [[61, 63, 65, 66, 67], "باران", "🌧️"],
  [[71, 73, 75, 77], "برف", "🌨️"],
  [[80, 81, 82], "رگبار باران", "🌧️"],
  [[85, 86], "رگبار برف", "❄️"],
  [[95, 96, 99], "رعد و برق", "⛈️"],
];

const numberFormat = new Intl.NumberFormat("fa-IR", { maximumFractionDigits: 1 });
const percentFormat = new Intl.NumberFormat("fa-IR", { style: "percent" });
// Interpret bare forecast dates in UTC so the browser's time zone cannot shift the weekday.
const weekdayFormat = new Intl.DateTimeFormat("fa-IR", { weekday: "long", timeZone: "UTC" });
const regionFormat = new Intl.DisplayNames("fa-IR", { type: "region", fallback: "none" });
const form = document.querySelector("#search-form");
const input = document.querySelector("#city-input");
const searchButton = document.querySelector("#search-button");
const unitButton = document.querySelector("#unit-toggle");
const message = document.querySelector("#message");
const choices = document.querySelector("#choices");
const choiceList = document.querySelector("#choice-list");
const recent = document.querySelector("#recent");
const recentList = document.querySelector("#recent-list");
const weather = document.querySelector("#weather");
const currentCard = document.querySelector("#current-card");
const currentTitle = document.querySelector("#current-title");
const cacheNote = document.querySelector("#cache-note");
const forecastList = document.querySelector("#forecast-list");
const forecastTemplate = document.querySelector("#forecast-template");

let busy = false;
let fahrenheit = readStorage("weather:fahrenheit") === true;
let recentCities = readStorage("weather:recent") ?? [];
let searchResults = [];
// Preserve the raw Open-Meteo response so changing the unit only changes the display.
let displayedWeather = null;

// Read optional browser storage without making it a requirement for using the page.
function readStorage(key) {
  try {
    return JSON.parse(localStorage.getItem(key));
  } catch {
    return null;
  }
}

// Keep serving live results if the browser blocks storage or runs out of space.
function writeStorage(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // The current page can still use the fetched weather and selected unit.
  }
}

// Share forecast entries across spellings and keep cities with different coordinates distinct.
function forecastKey(city) {
  return `weather:forecast:${city.latitude},${city.longitude}`;
}

// Encode either language in the query and handle non-success HTTP responses as failures.
async function fetchJSON(endpoint, params) {
  // Bypass the HTTP cache so the forecast's localStorage expiry controls refreshes.
  const response = await fetch(`${endpoint}?${new URLSearchParams(params)}`, { cache: "no-store" });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  return response.json();
}

// Lock city controls during a request while keeping the temperature switch available.
function setBusy(value) {
  busy = value;
  searchButton.disabled = value;
  for (const button of document.querySelectorAll("#choice-list button, #recent-list button")) {
    button.disabled = value;
  }
}

// Announce loading and errors in the same live region.
function showMessage(text, kind = "info") {
  message.dataset.kind = kind;
  message.textContent = text;
}

// Clear the previous view so it cannot be mistaken for the outcome of a new search.
function resetResults() {
  choices.hidden = true;
  choiceList.replaceChildren();
  weather.hidden = true;
  displayedWeather = null;
}

// Clear the invalid state as soon as the user begins correcting the query.
function clearInputError() {
  if (input.hasAttribute("aria-invalid")) {
    input.removeAttribute("aria-invalid");
    showMessage("");
  }
}

// Validate the form without a page reload, then select or display the matching cities.
async function handleSearch(event) {
  event.preventDefault();
  if (busy) return;

  const name = input.value.trim();
  if (!name) {
    input.setAttribute("aria-invalid", "true");
    showMessage("نام شهر را وارد کنید.", "error");
    input.focus();
    return;
  }

  input.removeAttribute("aria-invalid");
  resetResults();
  setBusy(true);
  showMessage("در حال جستجوی شهر…");
  try {
    // The geocoder omits results entirely when nothing matches.
    const { results = [] } = await fetchJSON(searchEndpoint, { name, count: 5, language: "fa" });
    searchResults = results;

    if (results.length === 0) {
      showMessage("شهری با این نام پیدا نشد", "error");
    } else if (results.length === 1) {
      await loadWeather(results[0]);
    } else {
      renderCityButtons(choiceList, results, true);
      choices.hidden = false;
      showMessage("چند نتیجه برای این نام پیدا شد.");
    }
  } catch {
    showMessage("جستجوی شهر انجام نشد. اتصال اینترنت را بررسی کنید و دوباره تلاش کنید.", "error");
  } finally {
    setBusy(false);
  }

  // Restore keyboard focus only if the previous control lost it during the request.
  if (document.activeElement === document.body) {
    if (!choices.hidden) choiceList.querySelector("button").focus();
    else if (!weather.hidden) currentTitle.focus();
    else input.focus();
  }
}

// Localize the region code when the geocoder omits the country name.
function countryName(city) {
  const region = city.country_code ? regionFormat.of(city.country_code) : "";
  return city.country || region || "کشور نامشخص";
}

// Use text nodes and bdi so API names render as text and retain their own direction.
function renderCityButtons(list, cities, showDetails) {
  list.replaceChildren();
  for (const [index, city] of cities.entries()) {
    const item = document.createElement("li");
    const button = document.createElement("button");
    const name = document.createElement("bdi");
    button.type = "button";
    button.dataset.index = index;
    button.disabled = busy;
    name.textContent = city.name;
    button.append(name);

    if (showDetails) {
      const details = document.createElement("span");
      const province = document.createElement("bdi");
      const country = document.createElement("bdi");
      details.className = "choice-details";
      province.textContent = city.admin1 || "استان نامشخص";
      country.textContent = countryName(city);
      details.append(province, "، ", country);
      button.append(details);
    }

    item.append(button);
    list.append(item);
  }
}

// Load a selected result or a recent city directly from its saved location.
async function handleCitySelection(event) {
  const button = event.target.closest("button");
  if (busy || !button) return;

  // The button index refers to the same list that rendered it.
  const cities = event.currentTarget === choiceList ? searchResults : recentCities;
  const city = cities[Number(button.dataset.index)];
  input.removeAttribute("aria-invalid");
  resetResults();
  setBusy(true);
  try {
    await loadWeather(city);
  } finally {
    setBusy(false);
  }

  if (document.activeElement === document.body) {
    if (weather.hidden) input.focus();
    else currentTitle.focus();
  }
}

// Reuse forecasts below 30 minutes old and keep an expired entry until its refresh succeeds.
async function loadWeather(city) {
  const key = forecastKey(city);
  const cached = readStorage(key);
  const age = cached ? Math.max(0, Date.now() - cached.receivedAt) : Infinity;
  let data;
  let note = "";

  showMessage("");
  if (age < 30 * minute) {
    data = cached.data;
    const minutes = numberFormat.format(Math.floor(age / minute));
    note = `از حافظهٔ موقت · ${minutes} دقیقه پیش`;
  } else {
    showMessage("در حال دریافت وضعیت هوا…");
    try {
      data = await fetchJSON(forecastEndpoint, {
        latitude: city.latitude,
        longitude: city.longitude,
        current: currentFields,
        daily: dailyFields,
        timezone: "auto",
        forecast_days: 7,
      });
      // Start the storage lifetime when the response arrives, rather than when the request starts.
      writeStorage(key, { receivedAt: Date.now(), data });
      showMessage("");
    } catch {
      showMessage("دریافت وضعیت هوا انجام نشد. اتصال اینترنت را بررسی کنید و دوباره تلاش کنید.", "error");
      if (!cached) return;
      data = cached.data;
      note = "داده‌ی قدیمی";
    }
  }

  displayedWeather = { city, data };
  cacheNote.textContent = note;
  cacheNote.hidden = !note;
  renderWeather();
  weather.hidden = false;
  rememberCity(city);
}

// Move a displayed city to the front, deduplicate by coordinates and retain at most five.
function rememberCity(city) {
  const key = forecastKey(city);
  const updated = [city];
  for (const previous of recentCities) {
    if (updated.length === 5) break;
    if (forecastKey(previous) !== key) updated.push(previous);
  }
  recentCities = updated;
  writeStorage("weather:recent", recentCities);
  renderCityButtons(recentList, recentCities, false);
  recent.hidden = false;
}

// Use a single WMO lookup for the current card and the forecast.
function describeWeather(code, isNight = false) {
  for (const [codes, description, icon, nightIcon = icon] of weatherGroups) {
    if (codes.includes(code)) return { description, icon: isNight ? nightIcon : icon };
  }
  return { description: "نامشخص", icon: "❔" };
}

// Convert from raw Celsius before rounding so repeated unit switches cannot accumulate error.
function formatTemperature(celsius) {
  if (!Number.isFinite(celsius)) return "—";
  const value = fahrenheit ? celsius * 9 / 5 + 32 : celsius;
  return `${numberFormat.format(value)} °${fahrenheit ? "F" : "C"}`;
}

// Divide the API's 0–100 percentage by 100 for Intl.NumberFormat, which expects a fraction.
function formatPercent(value) {
  return Number.isFinite(value) ? percentFormat.format(value / 100) : "—";
}

// Render current conditions and the forecast from the same raw response. CSS owns theme colors.
function renderWeather() {
  const { city, data: { current, daily } } = displayedWeather;
  const isNight = current.is_day === 0;
  const { description, icon } = describeWeather(current.weather_code, isNight);

  document.querySelector("#city-name").textContent = city.name;
  document.querySelector("#country-name").textContent = countryName(city);
  document.querySelector("#current-description").textContent = description;
  document.querySelector("#current-icon").textContent = icon;
  document.querySelector("#temperature").textContent = formatTemperature(current.temperature_2m);
  document.querySelector("#feels-like").textContent = formatTemperature(current.apparent_temperature);
  document.querySelector("#humidity").textContent = formatPercent(current.relative_humidity_2m);
  document.querySelector("#wind").textContent = Number.isFinite(current.wind_speed_10m)
    ? `${numberFormat.format(current.wind_speed_10m)} کیلومتر بر ساعت`
    : "—";
  currentCard.classList.toggle("is-night", isNight);

  renderForecast(daily);
}

// Read the date, icon, temperatures and rain chance from the same index in the daily arrays.
function renderForecast(daily) {
  const cards = document.createDocumentFragment();

  for (const [index, date] of daily.time.entries()) {
    const card = forecastTemplate.content.cloneNode(true);
    const { description, icon } = describeWeather(daily.weather_code[index]);
    const weatherIcon = card.querySelector(".forecast-icon");

    card.querySelector("h3").textContent = index === 0 ? "امروز" : weekdayFormat.format(new Date(date));
    weatherIcon.textContent = icon;
    weatherIcon.setAttribute("aria-label", description);
    weatherIcon.title = description;
    card.querySelector(".high").textContent = formatTemperature(daily.temperature_2m_max[index]);
    card.querySelector(".low").textContent = formatTemperature(daily.temperature_2m_min[index]);
    card.querySelector(".rain").textContent = formatPercent(daily.precipitation_probability_max[index]);
    cards.append(card);
  }

  forecastList.replaceChildren(cards);
}

// Persist the switch and repaint the visible temperatures without any request.
function toggleUnit() {
  fahrenheit = !fahrenheit;
  writeStorage("weather:fahrenheit", fahrenheit);
  unitButton.setAttribute("aria-pressed", fahrenheit);
  if (displayedWeather) renderWeather();
}

form.addEventListener("submit", handleSearch);
input.addEventListener("input", clearInputError);
choiceList.addEventListener("click", handleCitySelection);
recentList.addEventListener("click", handleCitySelection);
unitButton.addEventListener("click", toggleUnit);
// Restore the unit and recent buttons without fetching weather on page load.
unitButton.setAttribute("aria-pressed", fahrenheit);
renderCityButtons(recentList, recentCities, false);
recent.hidden = recentCities.length === 0;
