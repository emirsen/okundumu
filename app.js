// App State
const state = {
    currentTheme: localStorage.getItem('theme') || 'dark',
    trackedCities: [], // Array of { city, country, data, nextPrayer }
    timerInterval: null,
    notificationsEnabled: localStorage.getItem('notificationsEnabled') === 'true',
    sentNotifications: JSON.parse(localStorage.getItem('sentNotifications') || '{}')
};
const CONTACT_FORM_ENDPOINT = 'https://formspree.io/f/mnjbzldo';

// Türkiye'deki Ramazan tarihleri (Diyanet 2027 Dini Günler Listesi):
// https://vakithesaplama.diyanet.gov.tr/icerik.php?icerik=154
const RAMADAN_SEASON = {
    start: '2027-02-08',
    end: '2027-03-08'
};
const ramadanDateFormatter = new Intl.DateTimeFormat('tr-TR', {
    timeZone: 'Europe/Istanbul', day: '2-digit', month: '2-digit', year: 'numeric'
});
let ramadanRequestId = 0;

// DOM Elements
const themeToggle = document.getElementById('theme-toggle');
const geoBtn = document.getElementById('geo-btn');
const shareBtn = document.getElementById('share-btn');
const notifyBtn = document.getElementById('notify-btn');
const contactBtn = document.getElementById('contact-btn');
const contactModal = document.getElementById('contact-modal');
const contactCloseBtn = document.getElementById('contact-close-btn');
const contactForm = document.getElementById('contact-form');
const contactSubmitBtn = document.getElementById('contact-submit-btn');
const contactStatusText = document.getElementById('contact-status-text');
const dashboard = document.getElementById('dashboard');

// Prayer Name Translations
const prayerTranslations = {
    'Fajr': 'İmsak',
    'Sunrise': 'Güneş',
    'Dhuhr': 'Öğle',
    'Asr': 'İkindi',
    'Maghrib': 'Akşam',
    'Isha': 'Yatsı'
};

const prayerOrder = ['Fajr', 'Sunrise', 'Dhuhr', 'Asr', 'Maghrib', 'Isha'];

// Initialization
document.addEventListener('DOMContentLoaded', () => {
    applyTheme(state.currentTheme);
    document.getElementById('imsakiye-year').textContent = RAMADAN_SEASON.start.slice(0, 4);
    // populateProvinceDropdown(); // Removed

    updateDashboardUI(); // Ensure UI runs once to show empty state if needed
    syncNotificationStateUI();
    setupContactUI();

    // On first load: ask location first, then ask notification permission.
    getUserLocation(true);

    startTimer();

    // Setup Print Button
    const printBtn = document.getElementById('print-btn');
    if (printBtn) {
        printBtn.addEventListener('click', () => {
            window.print();
        });
    }
});

// Theme Logic
themeToggle.addEventListener('click', () => {
    state.currentTheme = state.currentTheme === 'dark' ? 'light' : 'dark';
    localStorage.setItem('theme', state.currentTheme);
    applyTheme(state.currentTheme);
});

function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    const icon = themeToggle.querySelector('.icon');
    icon.textContent = theme === 'dark' ? '🌙' : '☀️';
}

// Data Management
// Data Management
// function populateProvinceDropdown() { ... } // Removed


// Geolocation Logic
geoBtn.addEventListener('click', () => getUserLocation(false));

// Share Logic
shareBtn.addEventListener('click', () => {
    const url = window.location.href;
    navigator.clipboard.writeText(url).then(() => {
        const icon = shareBtn.querySelector('.icon');
        const originalIcon = icon.textContent;
        icon.textContent = '✅';
        setTimeout(() => {
            icon.textContent = originalIcon;
        }, 2000);
    }).catch(err => {
        console.error('Failed to copy link: ', err);
    });
});

if (notifyBtn) {
    notifyBtn.addEventListener('click', async () => {
        if (!('Notification' in window)) {
            alert('Tarayıcınız bildirimleri desteklemiyor.');
            return;
        }

        if (state.notificationsEnabled) {
            state.notificationsEnabled = false;
            localStorage.setItem('notificationsEnabled', 'false');
            syncNotificationStateUI();
            return;
        }

        const permission = await Notification.requestPermission();
        if (permission === 'granted') {
            state.notificationsEnabled = true;
            localStorage.setItem('notificationsEnabled', 'true');
            syncNotificationStateUI();
            alert('Bildirimler açıldı: İmsak ve Akşam için 15 dk önce ve vakitte uyarı alacaksınız.');
        } else {
            alert('Bildirim izni verilmedi.');
        }
    });
}


function getUserLocation(askNotificationAfter = false) {
    if (navigator.geolocation) {
        navigator.geolocation.getCurrentPosition(
            (position) => {
                const { latitude, longitude } = position.coords;
                findNearestProvince(latitude, longitude);
                if (askNotificationAfter) {
                    requestNotificationPermissionOnEntry();
                }
            },
            (error) => {
                console.error("Location access denied or failed", error);
                // Default to Istanbul if failed and list is empty
                if (state.trackedCities.length === 0) {
                    addCityToDashboard("İstanbul");
                }
                if (askNotificationAfter) {
                    requestNotificationPermissionOnEntry();
                }
            }
        );
    } else {
        alert("Tarayıcınız konum servisini desteklemiyor.");
        if (askNotificationAfter) {
            requestNotificationPermissionOnEntry();
        }
    }
}

function findNearestProvince(lat, lng) {
    let nearest = null;
    let minDistance = Infinity;

    provinces.forEach(p => {
        const distance = getDistanceFromLatLonInKm(lat, lng, p.lat, p.lng);
        if (distance < minDistance) {
            minDistance = distance;
            nearest = p;
        }
    });

    if (nearest) {
        // Only add if not empty or replace? 
        // User might want to track multiple. Use "Add" logic.
        // But if it's the first load, maybe clear others?
        // Let's just add it.
        addCityToDashboard(nearest.name);
    }
}

function getDistanceFromLatLonInKm(lat1, lon1, lat2, lon2) {
    var R = 6371; // Radius of the earth in km
    var dLat = deg2rad(lat2 - lat1);  // deg2rad below
    var dLon = deg2rad(lon2 - lon1);
    var a =
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(deg2rad(lat1)) * Math.cos(deg2rad(lat2)) *
        Math.sin(dLon / 2) * Math.sin(dLon / 2);
    var c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    var d = R * c; // Distance in km
    return d;
}

function deg2rad(deg) {
    return deg * (Math.PI / 180)
}

async function addCityToDashboard(cityName) {
    if (state.trackedCities.find(c => c.city === cityName)) {
        alert(`${cityName} zaten listenizde.`);
        return;
    }

    try {
        const data = await fetchPrayerTimes(cityName);
        if (data) {
            const cityObj = {
                city: cityName,
                country: "Turkey",
                timings: data.timings,
                date: data.date,
                nextPrayer: null
            };
            updateCityPrayerStatus(cityObj);
            state.trackedCities.push(cityObj);
            sortAndRenderCities();

            // Also load Ramadan Calendar for this city
            loadRamadanCalendar(cityName);
        }
    } catch (error) {
        console.error(`Failed to load ${cityName}:`, error);
    }
}

async function loadRamadanCalendar(cityName) {
    const requestId = ++ramadanRequestId;
    const grid = document.getElementById('ramadan-grid');
    const cityTitle = document.getElementById('imsakiye-city');

    if (cityTitle) cityTitle.textContent = `(${cityName})`;

    grid.innerHTML = '<div style="grid-column: 1/-1; text-align: center; padding: 2rem;">Ramazan verileri yükleniyor...</div>';

    try {
        const dates = getRamadanDateKeys();
        const months = [...new Set(dates.map(date => date.slice(0, 7)))];
        const data = await Promise.all(months.map(monthKey => {
            const [year, month] = monthKey.split('-').map(Number);
            return fetchMonthlyPrayerTimes(cityName, month, year);
        }));
        if (requestId !== ramadanRequestId) return;

        const byDate = new Map();
        for (const day of data.flat()) {
            const match = /^(\d{2})-(\d{2})-(\d{4})$/.exec(day?.date?.gregorian?.date ?? '');
            if (match) byDate.set(`${match[3]}-${match[2]}-${match[1]}`, day);
        }

        const days = dates.map(date => byDate.get(date));
        const fields = ['Fajr', 'Dhuhr', 'Asr', 'Maghrib', 'Isha'];
        if (days.some(day => !fields.every(field =>
            /^(?:[01]\d|2[0-3]):[0-5]\d(?: \(\S+\))?$/.test(day?.timings?.[field] ?? '')
        ))) {
            throw new Error('Eksik veya geçersiz imsakiye verisi');
        }

        renderRamadanGrid(days);
    } catch (error) {
        if (requestId !== ramadanRequestId) return;
        console.error('Ramazan takvimi:', error);
        grid.innerHTML = '<div role="status" style="grid-column: 1/-1; text-align: center; padding: 2rem; color: #e74c3c;">Ramazan takvimi yüklenemedi. Lütfen sayfayı yenileyip tekrar deneyin.</div>';
    }
}

function getRamadanDateKeys() {
    // Takvim günü bir saat dilimine ait an değildir. UTC yalnızca gün artırmak için kullanılır.
    const date = new Date(`${RAMADAN_SEASON.start}T00:00:00Z`);
    const end = new Date(`${RAMADAN_SEASON.end}T00:00:00Z`);
    const dates = [];
    while (date <= end) {
        dates.push(date.toISOString().slice(0, 10));
        date.setUTCDate(date.getUTCDate() + 1);
    }
    return dates;
}

async function fetchMonthlyPrayerTimes(city, month, year) {
    const params = new URLSearchParams({
        city, country: 'Turkey', method: '13', month: String(month), year: String(year)
    });
    const response = await fetch(`https://api.aladhan.com/v1/calendarByCity?${params}`);
    if (!response.ok) throw new Error(`AlAdhan HTTP ${response.status}`);
    const json = await response.json();
    if (json.code !== 200 || !Array.isArray(json.data)) {
        throw new Error('AlAdhan aylık takvim verisi dönmedi');
    }
    return json.data;
}

function renderRamadanGrid(ramadanDays) {
    const grid = document.getElementById('ramadan-grid');
    grid.innerHTML = '';

    const today = ramadanDateFormatter.format(new Date()).replace(/\./g, '/');

    ramadanDays.forEach((day, index) => {
        const ramadanDay = index + 1;
        const dateStr = day.date.gregorian.date; // DD-MM-YYYY
        const [d, m, y] = dateStr.split('-');
        const formattedDate = `${d}/${m}/${y}`;

        const isToday = formattedDate === today;

        const card = document.createElement('div');
        card.className = `ramadan-day-card ${isToday ? 'today' : ''}`;

        card.innerHTML = `
            <div class="day-header">
                <span class="ramadan-day-num">${ramadanDay}. Gün</span>
                <span class="ramadan-date">${formattedDate}</span>
            </div>
            <div class="ramadan-times">
                <div class="ramadan-time-row imsak">
                    <span class="time-label">İmsak</span>
                    <span class="time-value">${day.timings.Fajr.split(' ')[0]}</span>
                </div>
                <div class="ramadan-time-row">
                    <span class="time-label">Öğle</span>
                    <span class="time-value">${day.timings.Dhuhr.split(' ')[0]}</span>
                </div>
                <div class="ramadan-time-row">
                    <span class="time-label">İkindi</span>
                    <span class="time-value">${day.timings.Asr.split(' ')[0]}</span>
                </div>
                <div class="ramadan-time-row aksam">
                    <span class="time-label">Akşam</span>
                    <span class="time-value">${day.timings.Maghrib.split(' ')[0]}</span>
                </div>
                <div class="ramadan-time-row">
                    <span class="time-label">Yatsı</span>
                    <span class="time-value">${day.timings.Isha.split(' ')[0]}</span>
                </div>
            </div>
        `;
        grid.appendChild(card);
    });
}

async function fetchPrayerTimes(city) {
    try {
        const response = await fetch(`https://api.aladhan.com/v1/timingsByCity?city=${city}&country=Turkey&method=13`);
        // Method 13 is Diyanet İşleri Başkanlığı (Turkey)
        const json = await response.json();
        if (json.code === 200) {
            return json.data;
        }
        return null;
    } catch (error) {
        console.error('API Error:', error);
        return null;
    }
}

// Logic: Prayer Times & Sorting
function startTimer() {
    if (state.timerInterval) clearInterval(state.timerInterval);
    state.timerInterval = setInterval(() => {
        state.trackedCities.forEach(cityObj => {
            updateCityPrayerStatus(cityObj);
            checkPrayerNotifications(cityObj);
        });
        updateDashboardUI();
    }, 1000);
}

function updateCityPrayerStatus(cityObj) {
    const now = new Date();

    let upcomingPrayers = [];

    // Check for today's prayers
    for (let prayerKey of prayerOrder) {
        const timeStr = cityObj.timings[prayerKey];
        if (!timeStr) continue;

        const [hours, minutes] = timeStr.split(':').map(Number);

        let prayerDate = new Date();
        prayerDate.setHours(hours, minutes, 0, 0);

        if (prayerDate > now) {
            upcomingPrayers.push({ name: prayerKey, time: prayerDate, trName: prayerTranslations[prayerKey] });
        }
    }

    // If no prayers left today, next is Fajr tomorrow
    if (upcomingPrayers.length === 0) {
        const fajrTimeStr = cityObj.timings['Fajr'];
        const [hours, minutes] = fajrTimeStr.split(':').map(Number);
        let tomorrowFajr = new Date();
        tomorrowFajr.setDate(tomorrowFajr.getDate() + 1);
        tomorrowFajr.setHours(hours, minutes, 0, 0);

        upcomingPrayers.push({
            name: 'Fajr',
            time: tomorrowFajr,
            trName: prayerTranslations['Fajr'],
            isTomorrow: true
        });
    }

    // Sort upcoming
    upcomingPrayers.sort((a, b) => a.time - b.time);

    const next = upcomingPrayers[0];

    // Calculate time diff
    const diffMs = next.time - now;
    const diffHrs = Math.floor((diffMs % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
    const diffMins = Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60));
    const diffSecs = Math.floor((diffMs % (1000 * 60)) / 1000);

    cityObj.nextPrayer = {
        name: next.name,
        trName: next.trName,
        time: next.time,
        timeRemainingStr: `${diffHrs}s ${diffMins}dk ${diffSecs}sn`,
        msRemaining: diffMs
    };
}

function sortAndRenderCities() {
    state.trackedCities.sort((a, b) => a.nextPrayer.msRemaining - b.nextPrayer.msRemaining);
    dashboard.innerHTML = '';
    state.trackedCities.forEach(city => {
        const card = createCityCard(city);
        dashboard.appendChild(card);
    });
}

function updateDashboardUI() {
    const container = document.getElementById('dashboard');

    if (state.trackedCities.length === 0) {
        // Render Empty State (Selector only) if it doesn't exist
        if (!document.getElementById('empty-state-card')) {
            container.innerHTML = '';
            container.appendChild(createEmptyStateCard());
        }
        return;
    }

    // Remove empty state if present
    const emptyCard = document.getElementById('empty-state-card');
    if (emptyCard) emptyCard.remove();

    state.trackedCities.forEach(city => {
        let card = document.getElementById(`city-card-${city.city}`);
        if (!card) {
            card = createCityCard(city);
            container.appendChild(card);
        } else {
            updateCityCardContent(card, city);
        }
    });

    // Remove cities that are no longer tracked
    const trackedNames = state.trackedCities.map(c => c.city);
    Array.from(container.children).forEach(child => {
        if (child.id === 'empty-state-card') return; // Don't remove if we just added it (though logic above handles this)
        const cityName = child.id.replace('city-card-', '');
        if (!trackedNames.includes(cityName)) {
            child.remove();
        }
    });
}

function createEmptyStateCard() {
    const card = document.createElement('div');
    card.className = 'city-card';
    card.id = 'empty-state-card';

    // Generate full options list
    const sortedProvinces = [...provinces].sort((a, b) => a.name.localeCompare(b.name, 'tr'));
    let optionsHtml = sortedProvinces.map(p =>
        `<option value="${p.name}">${p.name}</option>`
    ).join('');

    card.innerHTML = `
        <div class="city-header">
            <select class="city-name-select" onchange="handleCityChange(this.value)">
                <option value="" disabled selected>İl Seçiniz</option>
                ${optionsHtml}
            </select>
        </div>
        <div style="text-align: center; color: var(--text-secondary); padding: 2rem;">
            Lütfen bir il seçin veya konumunuzu kullanın.
        </div>
    `;
    return card;
}

function createCityCard(city) {
    const card = document.createElement('div');
    card.className = 'city-card';
    card.id = `city-card-${city.city}`;

    const np = city.nextPrayer; // Reference for initial build

    // Generate options
    const sortedProvinces = [...provinces].sort((a, b) => a.name.localeCompare(b.name, 'tr'));
    let optionsHtml = sortedProvinces.map(p =>
        `<option value="${p.name}" ${p.name === city.city ? 'selected' : ''}>${p.name}</option>`
    ).join('');

    // Static portions (Header with Select) + Containers for dynamic content
    card.innerHTML = `
        <div class="city-header">
             <select class="city-name-select" onchange="handleCityChange(this.value)">
                ${optionsHtml}
            </select>
        </div>
        
        <div class="next-prayer-highlight" id="next-prayer-container-${city.city}">
            <!-- Content injected by update -->
        </div>
        
        <div class="timings-list" id="timings-list-${city.city}">
             <!-- Content injected by update -->
        </div>
    `;

    // Populate dynamic portions
    updateCityCardContent(card, city);

    return card;
}

function updateCityCardContent(card, city) {
    const np = city.nextPrayer;

    let timingsHtml = prayerOrder.map(key => {
        const time = city.timings[key];
        const trName = prayerTranslations[key];

        const [h, m] = time.split(':').map(Number);
        const now = new Date();
        const pDate = new Date();
        pDate.setHours(h, m, 0, 0);

        let statusClass = '';
        let statusText = ''; // Vakit Geçti / Yaklaşıyor

        if (key === np.name) {
            statusClass = 'active';
            statusText = 'Sıradaki';
        } else if (pDate < now) {
            statusClass = 'passed';
            statusText = 'Geçti';
        } else {
            statusText = 'Yaklaşıyor';
        }

        // Custom Styles
        // "imsak" (Fajr) -> Yellow, Bold
        // "akşam" (Maghrib) -> Green, Bold
        let rowStyle = '';
        if (key === 'Fajr') {
            rowStyle = 'color: var(--color-yellow); font-weight: bold;';
        } else if (key === 'Maghrib') {
            rowStyle = 'color: var(--accent); font-weight: bold;';
        }

        return `<li class="${statusClass}" style="${rowStyle}">
            <span class="prayer-name">${trName}</span> 
            <span class="prayer-time" style="font-weight: inherit;">${time}</span>
        </li>`;
    }).join('');

    // Partial Update: Next Prayer Section
    const nextContainer = card.querySelector(`#next-prayer-container-${city.city}`);
    if (nextContainer) {
        nextContainer.innerHTML = `
            <div class="next-label">Sıradaki Vakit: ${np.trName}</div>
            <div class="next-time">${np.timeRemainingStr}</div>
        `;
    }

    // Partial Update: Timings List
    const listContainer = card.querySelector(`#timings-list-${city.city}`);
    if (listContainer) {
        listContainer.innerHTML = timingsHtml;
    }
}

// Global handler for inline select
window.handleCityChange = function (newCity) {
    if (newCity) {
        state.trackedCities = [];
        addCityToDashboard(newCity);
    }
};

function setupContactUI() {
    if (!contactBtn || !contactModal || !contactCloseBtn || !contactForm) return;

    contactBtn.addEventListener('click', () => {
        contactModal.classList.add('open');
        contactModal.setAttribute('aria-hidden', 'false');
    });

    contactCloseBtn.addEventListener('click', closeContactModal);

    contactModal.addEventListener('click', (event) => {
        if (event.target === contactModal) {
            closeContactModal();
        }
    });

    contactForm.addEventListener('submit', async (event) => {
        event.preventDefault();
        const formData = new FormData(contactForm);
        const name = (formData.get('name') || '').toString().trim();
        const email = (formData.get('email') || '').toString().trim();
        const message = (formData.get('message') || '').toString().trim();

        if (CONTACT_FORM_ENDPOINT.includes('REPLACE_WITH_YOUR_FORM_ID')) {
            alert('Bulut iletişim endpointi ayarlı değil. app.js içinde CONTACT_FORM_ENDPOINT değerini güncelleyin.');
            return;
        }

        setContactFormSending(true, 'Gönderiliyor...');

        const payload = {
            name,
            email,
            message,
            page: window.location.href,
            createdAt: new Date().toISOString()
        };

        try {
            const response = await fetch(CONTACT_FORM_ENDPOINT, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Accept': 'application/json'
                },
                body: JSON.stringify(payload)
            });

            if (!response.ok) {
                throw new Error('Cloud form submit failed');
            }

            contactForm.reset();
            closeContactModal();
            setContactFormSending(false, 'Mesajınız buluta kaydedildi ve iletildi.');
            alert('Mesajınız gönderildi.');
        } catch (error) {
            console.error(error);
            setContactFormSending(false, 'Gönderim başarısız. Lütfen tekrar deneyin.');
            alert('Mesaj gönderilemedi. Lütfen tekrar deneyin.');
        }
    });
}

function closeContactModal() {
    if (!contactModal) return;
    contactModal.classList.remove('open');
    contactModal.setAttribute('aria-hidden', 'true');
}

function setContactFormSending(isSending, statusText) {
    if (contactSubmitBtn) {
        contactSubmitBtn.disabled = isSending;
        contactSubmitBtn.textContent = isSending ? 'Gönderiliyor...' : 'Gönder';
    }
    if (contactStatusText && statusText) {
        contactStatusText.textContent = statusText;
    }
}

function syncNotificationStateUI() {
    if (!notifyBtn) return;
    if (!('Notification' in window) || Notification.permission !== 'granted') {
        state.notificationsEnabled = false;
        localStorage.setItem('notificationsEnabled', 'false');
    }
    notifyBtn.classList.toggle('active', state.notificationsEnabled);
    notifyBtn.title = state.notificationsEnabled ? 'Bildirimler Açık' : 'İmsak ve Akşam bildirimi';
}

async function requestNotificationPermissionOnEntry() {
    if (!('Notification' in window)) return;

    if (Notification.permission === 'granted') {
        state.notificationsEnabled = true;
        localStorage.setItem('notificationsEnabled', 'true');
        syncNotificationStateUI();
        return;
    }

    if (Notification.permission === 'denied') {
        state.notificationsEnabled = false;
        localStorage.setItem('notificationsEnabled', 'false');
        syncNotificationStateUI();
        return;
    }

    const permission = await Notification.requestPermission();
    if (permission === 'granted') {
        state.notificationsEnabled = true;
        localStorage.setItem('notificationsEnabled', 'true');
    } else {
        state.notificationsEnabled = false;
        localStorage.setItem('notificationsEnabled', 'false');
    }
    syncNotificationStateUI();
}

function checkPrayerNotifications(cityObj) {
    if (!state.notificationsEnabled || !('Notification' in window) || Notification.permission !== 'granted') return;

    const now = new Date();
    const targets = [
        { key: 'Fajr', trName: 'İmsak', offsetMinutes: 15, type: 'before' },
        { key: 'Fajr', trName: 'İmsak', offsetMinutes: 0, type: 'exact' },
        { key: 'Maghrib', trName: 'Akşam', offsetMinutes: 15, type: 'before' },
        { key: 'Maghrib', trName: 'Akşam', offsetMinutes: 0, type: 'exact' }
    ];

    for (const target of targets) {
        const timeStr = cityObj.timings[target.key];
        if (!timeStr) continue;

        const [hours, minutes] = timeStr.split(':').map(Number);
        const prayerDate = new Date();
        prayerDate.setHours(hours, minutes, 0, 0);

        const diffMs = prayerDate - now;
        const shouldTrigger = target.type === 'before'
            ? diffMs <= target.offsetMinutes * 60 * 1000 && diffMs > (target.offsetMinutes - 1) * 60 * 1000
            : diffMs <= 0 && diffMs > -60 * 1000;

        if (!shouldTrigger) continue;

        const key = `${cityObj.city}-${getLocalDateKey(now)}-${target.key}-${target.type}`;
        if (state.sentNotifications[key]) continue;

        const title = target.type === 'before'
            ? `${target.trName} vaktine 15 dakika kaldı`
            : `${target.trName} vakti girdi`;
        const body = `${cityObj.city} - ${timeStr}`;

        new Notification(title, { body, tag: key });
        state.sentNotifications[key] = true;
        localStorage.setItem('sentNotifications', JSON.stringify(state.sentNotifications));
    }
}

function getLocalDateKey(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}
