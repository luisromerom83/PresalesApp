// --- Calendar import (Outlook published ICS link or exported .ics file) ---
// Meetings are linked to an account (and optionally an opportunity) and stored locally in
// calendar.json inside the data folder. The ICS link itself is kept in settings.json only.
/* global currentConfig, getTranslation, escapeHtml, jsArg, showToast, normalizeName, isOpenOpportunity,
   renderOpportunities, refreshFollowupBadge, startOfDay, DAY_MS, getAppLocale, openNotes */

const CALENDAR_FILE = 'calendar.json';
const CALENDAR_PAST_DAYS = 90;
const CALENDAR_FUTURE_DAYS = 30;
const CALENDAR_KEEP_IGNORED_DAYS = 180;
const CALENDAR_MAX_ROWS = 300;
const DEFAULT_INTERNAL_DOMAINS = 'quadient.com';
const GENERIC_EMAIL_DOMAINS = new Set([
    'gmail.com', 'googlemail.com', 'hotmail.com', 'outlook.com', 'live.com', 'msn.com', 'yahoo.com',
    'yahoo.com.mx', 'yahoo.com.br', 'icloud.com', 'me.com', 'aol.com', 'proton.me', 'protonmail.com',
    'uol.com.br', 'bol.com.br', 'terra.com.br', 'prodigy.net.mx', 'teams.microsoft.com'
]);
const LEGAL_SUFFIX_WORDS = new Set([
    'sa', 'sab', 'sapi', 'cv', 'de', 'rl', 'srl', 'ltda', 'ltd', 'limitada', 'inc', 'llc', 'corp',
    'corporation', 'company', 'co', 'gmbh', 'ag', 'plc', 'spa', 'sas', 'me', 'eireli', 'the', 'grupo', 'group'
]);
const PUBLIC_SUFFIX_LABELS = new Set([
    'com', 'net', 'org', 'gov', 'gob', 'edu', 'mil', 'int', 'co', 'br', 'mx', 'ar', 'cl', 'pe', 'uy', 'py',
    'bo', 'ec', 've', 'cr', 'pa', 'gt', 'hn', 'sv', 'ni', 'do', 'pr', 'us', 'es', 'pt', 'io', 'biz', 'info'
]);

// =====================================================================================
// ICS parsing (pure functions, no DOM)
// =====================================================================================

function icsUnescape(value) {
    return String(value || '').replace(/\\([\\;,nN])/g, (m, c) => (c === 'n' || c === 'N' ? '\n' : c));
}

function parseIcsLine(line) {
    // NAME;PARAM=a;PARAM="b:c":VALUE  (the first colon outside quotes ends the parameters)
    let inQuotes = false;
    let colon = -1;
    for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') inQuotes = !inQuotes;
        else if (ch === ':' && !inQuotes) { colon = i; break; }
    }
    if (colon === -1) return null;
    const head = line.slice(0, colon);
    const value = line.slice(colon + 1);
    const parts = head.match(/(?:[^;"]|"[^"]*")+/g) || [head];
    const name = parts[0].toUpperCase();
    const params = {};
    parts.slice(1).forEach(p => {
        const eq = p.indexOf('=');
        if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, '');
    });
    return { name, params, value };
}

const parseOffsetMinutes = (s) => {
    const m = String(s || '').match(/^([+-])(\d{2})(\d{2})/);
    if (!m) return 0;
    return (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3]));
};

function parseIcsWall(value) {
    const m = String(value || '').match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?)?(Z)?/);
    if (!m) return null;
    return {
        y: +m[1], mo: +m[2], d: +m[3],
        h: m[4] ? +m[4] : 0, mi: m[5] ? +m[5] : 0, s: m[6] ? +m[6] : 0,
        dateOnly: !m[4], utc: !!m[7]
    };
}

const wallMs = (w) => Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi, w.s);
const wallFromMs = (ms, timeOf) => {
    const d = new Date(ms);
    return {
        y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate(),
        h: timeOf ? timeOf.h : d.getUTCHours(), mi: timeOf ? timeOf.mi : d.getUTCMinutes(), s: timeOf ? timeOf.s : d.getUTCSeconds(),
        dateOnly: timeOf ? timeOf.dateOnly : false, utc: timeOf ? timeOf.utc : false
    };
};

const ICS_WEEKDAYS = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };

// Day of month of the n-th weekday (n < 0 counts from the end), or null
function nthWeekdayOfMonth(y, mo, weekday, n) {
    const daysInMonth = new Date(Date.UTC(y, mo, 0)).getUTCDate();
    if (n > 0) {
        const first = new Date(Date.UTC(y, mo - 1, 1)).getUTCDay();
        const day = 1 + ((weekday - first + 7) % 7) + (n - 1) * 7;
        return day <= daysInMonth ? day : null;
    }
    const last = new Date(Date.UTC(y, mo - 1, daysInMonth)).getUTCDay();
    const day = daysInMonth - ((last - weekday + 7) % 7) + (n + 1) * 7;
    return day >= 1 ? day : null;
}

function parseRrule(value) {
    const rule = {};
    String(value || '').split(';').forEach(part => {
        const [k, v] = part.split('=');
        if (k && v !== undefined) rule[k.toUpperCase()] = v;
    });
    return {
        freq: rule.FREQ,
        interval: Math.max(1, Number(rule.INTERVAL) || 1),
        count: rule.COUNT ? Number(rule.COUNT) : null,
        until: rule.UNTIL ? parseIcsWall(rule.UNTIL) : null,
        byDay: rule.BYDAY ? rule.BYDAY.split(',').map(s => {
            const m = s.trim().match(/^([+-]?\d+)?([A-Z]{2})$/);
            return m ? { n: m[1] ? Number(m[1]) : 0, wd: ICS_WEEKDAYS[m[2]] } : null;
        }).filter(Boolean) : [],
        byMonthDay: rule.BYMONTHDAY ? rule.BYMONTHDAY.split(',').map(Number) : [],
        byMonth: rule.BYMONTH ? rule.BYMONTH.split(',').map(Number) : [],
        bySetPos: rule.BYSETPOS ? Number(rule.BYSETPOS) : null,
        wkst: ICS_WEEKDAYS[rule.WKST] ?? 1
    };
}

// Offset (minutes east of UTC) of a VTIMEZONE at a given wall-clock time
function vtimezoneOffset(tz, wall) {
    if (!tz.components.length) return null;
    if (tz.components.length === 1) return tz.components[0].offsetTo;
    const t = wallMs(wall);
    const transitionIn = (c, year) => {
        if (!c.start) return null;
        if (c.rrule && c.rrule.byMonth.length && c.rrule.byDay.length) {
            const day = nthWeekdayOfMonth(year, c.rrule.byMonth[0], c.rrule.byDay[0].wd, c.rrule.byDay[0].n || 1);
            return day ? Date.UTC(year, c.rrule.byMonth[0] - 1, day, c.start.h, c.start.mi, c.start.s) : null;
        }
        return c.start.y <= year ? Date.UTC(year, c.start.mo - 1, c.start.d, c.start.h, c.start.mi, c.start.s) : null;
    };
    let best = null;
    for (const year of [wall.y, wall.y - 1]) {
        for (const c of tz.components) {
            const at = transitionIn(c, year);
            if (at !== null && at <= t && (!best || at > best.at)) best = { at, c };
        }
        if (best) break;
    }
    return (best ? best.c : tz.components.find(c => c.type === 'STANDARD') || tz.components[0]).offsetTo;
}

// Offset of an IANA zone (e.g. America/Mexico_City) at a wall-clock time, via Intl
function ianaOffset(tzid, wall) {
    try {
        const fmt = new Intl.DateTimeFormat('en-US', {
            timeZone: tzid, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
            hour: '2-digit', minute: '2-digit', second: '2-digit'
        });
        const guess = wallMs(wall);
        const parts = Object.fromEntries(fmt.formatToParts(new Date(guess)).map(p => [p.type, p.value]));
        const asWall = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour % 24, +parts.minute, +parts.second);
        return Math.round((asWall - guess) / 60000);
    } catch (e) {
        return null;
    }
}

function wallToDate(wall, tzid, timezones) {
    if (wall.utc) return new Date(wallMs(wall));
    if (wall.dateOnly) return new Date(wall.y, wall.mo - 1, wall.d);
    let offset = null;
    if (tzid && timezones[tzid]) offset = vtimezoneOffset(timezones[tzid], wall);
    if (offset === null && tzid) offset = ianaOffset(tzid, wall);
    if (offset === null) return new Date(wall.y, wall.mo - 1, wall.d, wall.h, wall.mi, wall.s); // floating
    return new Date(wallMs(wall) - offset * 60000);
}

function parseIcsDuration(value) {
    const m = String(value || '').match(/^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/);
    if (!m) return null;
    const ms = (((+m[2] || 0) * 7 + (+m[3] || 0)) * 86400 + (+m[4] || 0) * 3600 + (+m[5] || 0) * 60 + (+m[6] || 0)) * 1000;
    return m[1] === '-' ? -ms : ms;
}

// Wall-clock start times of a recurring event, from dtstart until `toMs` (inclusive)
function expandRrule(rule, start, toMs, maxIterations = 5000) {
    const out = [];
    const startMs = wallMs(start);
    const untilMs = rule.until ? wallMs(rule.until) : Infinity;
    let produced = 0;
    const accept = (ms) => {
        if (ms < startMs) return true;
        if (ms > untilMs || ms > toMs) return false;
        if (rule.count !== null && produced >= rule.count) return false;
        produced++;
        out.push(wallFromMs(ms, start));
        return true;
    };
    const dayMs = 86400000;
    const timeMs = ((start.h * 60 + start.mi) * 60 + start.s) * 1000;
    const monthDays = (y, mo) => {
        let days = [];
        if (rule.byDay.length) {
            rule.byDay.forEach(({ n, wd }) => {
                if (n) {
                    const d = nthWeekdayOfMonth(y, mo, wd, n);
                    if (d) days.push(d);
                } else {
                    for (let k = 1; k <= 5; k++) {
                        const d = nthWeekdayOfMonth(y, mo, wd, k);
                        if (d) days.push(d);
                    }
                }
            });
            days.sort((a, b) => a - b);
            if (rule.bySetPos) {
                const pick = rule.bySetPos > 0 ? days[rule.bySetPos - 1] : days[days.length + rule.bySetPos];
                days = pick ? [pick] : [];
            }
        } else if (rule.byMonthDay.length) {
            const dim = new Date(Date.UTC(y, mo, 0)).getUTCDate();
            days = rule.byMonthDay.map(d => (d < 0 ? dim + d + 1 : d)).filter(d => d >= 1 && d <= dim).sort((a, b) => a - b);
        } else {
            const dim = new Date(Date.UTC(y, mo, 0)).getUTCDate();
            days = start.d <= dim ? [start.d] : [];
        }
        return days;
    };

    for (let i = 0; i < maxIterations; i++) {
        let batch = [];
        if (rule.freq === 'DAILY') {
            batch = [startMs + i * rule.interval * dayMs];
        } else if (rule.freq === 'WEEKLY') {
            const startDay = Date.UTC(start.y, start.mo - 1, start.d);
            const startWd = new Date(startDay).getUTCDay();
            const weekStart = startDay - ((startWd - rule.wkst + 7) % 7) * dayMs + i * rule.interval * 7 * dayMs;
            const wds = rule.byDay.length ? rule.byDay.map(b => b.wd) : [startWd];
            batch = wds.map(wd => weekStart + ((wd - rule.wkst + 7) % 7) * dayMs + timeMs).sort((a, b) => a - b);
        } else if (rule.freq === 'MONTHLY') {
            const total = (start.mo - 1) + i * rule.interval;
            const y = start.y + Math.floor(total / 12);
            const mo = (total % 12) + 1;
            batch = monthDays(y, mo).map(d => Date.UTC(y, mo - 1, d) + timeMs);
        } else if (rule.freq === 'YEARLY') {
            const y = start.y + i * rule.interval;
            const months = rule.byMonth.length ? rule.byMonth : [start.mo];
            months.forEach(mo => monthDays(y, mo).forEach(d => batch.push(Date.UTC(y, mo - 1, d) + timeMs)));
        } else {
            return [start];
        }
        if (!batch.length) continue;
        for (const ms of batch) {
            if (!accept(ms)) return out;
        }
    }
    return out;
}

const extractEmail = (value) => {
    const m = String(value || '').match(/mailto:([^\s;]+)/i) || String(value || '').match(/([^\s:;<>"]+@[^\s:;<>"]+)/);
    return m ? m[1].toLowerCase() : '';
};

// Returns the meetings (one entry per occurrence) that start within [from, to]
function parseIcsCalendar(text, from, to) {
    const lines = String(text || '').replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '').split('\n');
    const timezones = {};
    const rawEvents = [];
    const stack = [];
    let current = null;
    let tz = null;
    let tzComp = null;

    for (const line of lines) {
        if (!line) continue;
        const prop = parseIcsLine(line);
        if (!prop) continue;
        if (prop.name === 'BEGIN') {
            const what = prop.value.toUpperCase();
            stack.push(what);
            if (what === 'VEVENT') current = { attendees: [], exdates: [] };
            else if (what === 'VTIMEZONE') tz = { id: '', components: [] };
            else if (tz && (what === 'STANDARD' || what === 'DAYLIGHT')) tzComp = { type: what, offsetTo: 0, start: null, rrule: null };
            continue;
        }
        if (prop.name === 'END') {
            const what = stack.pop();
            if (what === 'VEVENT' && current) { rawEvents.push(current); current = null; }
            else if (what === 'VTIMEZONE' && tz) { if (tz.id) timezones[tz.id] = tz; tz = null; }
            else if ((what === 'STANDARD' || what === 'DAYLIGHT') && tz && tzComp) { tz.components.push(tzComp); tzComp = null; }
            continue;
        }
        const inner = stack[stack.length - 1];
        if (tzComp && (inner === 'STANDARD' || inner === 'DAYLIGHT')) {
            if (prop.name === 'TZOFFSETTO') tzComp.offsetTo = parseOffsetMinutes(prop.value);
            else if (prop.name === 'DTSTART') tzComp.start = parseIcsWall(prop.value);
            else if (prop.name === 'RRULE') tzComp.rrule = parseRrule(prop.value);
            continue;
        }
        if (tz && inner === 'VTIMEZONE') {
            if (prop.name === 'TZID') tz.id = prop.value;
            continue;
        }
        if (!current || inner !== 'VEVENT') continue;
        switch (prop.name) {
            case 'UID': current.uid = prop.value; break;
            case 'SUMMARY': current.summary = icsUnescape(prop.value); break;
            case 'LOCATION': current.location = icsUnescape(prop.value); break;
            case 'DESCRIPTION': current.description = icsUnescape(prop.value); break;
            case 'STATUS': current.status = prop.value.toUpperCase(); break;
            case 'DTSTART': current.dtstart = parseIcsWall(prop.value); current.tzid = prop.params.TZID; break;
            case 'DTEND': current.dtend = parseIcsWall(prop.value); current.endTzid = prop.params.TZID; break;
            case 'DURATION': current.duration = parseIcsDuration(prop.value); break;
            case 'RRULE': current.rrule = parseRrule(prop.value); break;
            case 'RECURRENCE-ID': current.recurrenceId = parseIcsWall(prop.value); current.recurrenceTzid = prop.params.TZID; break;
            case 'EXDATE':
                prop.value.split(',').forEach(v => {
                    const w = parseIcsWall(v);
                    if (w) current.exdates.push({ w, tzid: prop.params.TZID });
                });
                break;
            case 'ORGANIZER': current.organizer = extractEmail(prop.value); current.organizerName = prop.params.CN || ''; break;
            case 'ATTENDEE': {
                const email = extractEmail(prop.value);
                if (email) current.attendees.push({ email, name: prop.params.CN || '' });
                break;
            }
            case 'X-MICROSOFT-CDO-BUSYSTATUS': current.busy = prop.value.toUpperCase(); break;
            default: break;
        }
    }

    const fromMs = from.getTime();
    const toMs = to.getTime();
    const overrides = new Map(); // uid|originalStartMs -> override event
    rawEvents.filter(e => e.recurrenceId && e.uid).forEach(e => {
        const original = wallToDate(e.recurrenceId, e.recurrenceTzid || e.tzid, timezones);
        overrides.set(`${e.uid}|${original.getTime()}`, e);
    });

    const out = [];
    const build = (e, start, originalStart) => {
        let durationMs = e.duration ?? null;
        if (durationMs === null && e.dtend) durationMs = wallToDate(e.dtend, e.endTzid || e.tzid, timezones) - wallToDate(e.dtstart, e.tzid, timezones);
        if (durationMs === null) durationMs = e.dtstart.dateOnly ? 86400000 : 0;
        const end = new Date(start.getTime() + durationMs);
        if (end.getTime() < fromMs || start.getTime() > toMs) return;
        const uid = e.uid || `${e.summary}|${e.dtstart && wallMs(e.dtstart)}`;
        out.push({
            key: `${uid}|${originalStart.toISOString()}`,
            uid,
            recurring: !!(e.rrule || e.recurrenceId),
            summary: (e.summary || '').trim(),
            location: (e.location || '').trim(),
            description: (e.description || '').slice(0, 2000),
            start: start.toISOString(),
            end: end.toISOString(),
            allDay: !!(e.dtstart && e.dtstart.dateOnly),
            organizer: e.organizer || '',
            attendees: e.attendees,
            cancelled: e.status === 'CANCELLED' || /^(canceled|cancelled|cancelado|cancelada)\s*:/i.test(e.summary || '')
        });
    };

    rawEvents.forEach(e => {
        if (!e.dtstart || e.recurrenceId) return;
        if (!e.rrule) {
            const start = wallToDate(e.dtstart, e.tzid, timezones);
            build(e, start, start);
            return;
        }
        // Expand in the event's own wall-clock time so DST changes keep the local hour
        const toWall = new Date(toMs + 2 * 86400000);
        const walls = expandRrule(e.rrule, e.dtstart, Date.UTC(toWall.getUTCFullYear(), toWall.getUTCMonth(), toWall.getUTCDate(), 23, 59, 59));
        const excluded = new Set(e.exdates.map(x => wallToDate(x.w, x.tzid || e.tzid, timezones).getTime()));
        walls.forEach(w => {
            const start = wallToDate(w, e.tzid, timezones);
            if (excluded.has(start.getTime())) return;
            const override = overrides.get(`${e.uid}|${start.getTime()}`);
            if (override) {
                overrides.delete(`${e.uid}|${start.getTime()}`);
                if (override.dtstart) build({ ...override, rrule: e.rrule }, wallToDate(override.dtstart, override.tzid, timezones), start);
                return;
            }
            build(e, start, start);
        });
    });
    // Moved occurrences whose series is not in the file
    overrides.forEach((o, key) => {
        if (o.dtstart) build(o, wallToDate(o.dtstart, o.tzid, timezones), new Date(Number(key.split('|').pop())));
    });
    return out;
}

// =====================================================================================
// Matching meetings to accounts / opportunities
// =====================================================================================

const calNormalize = (text) => String(text || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ').trim();

function accountCoreName(name) {
    const words = calNormalize(name).split(' ').filter(Boolean);
    // "S.A.B. de C.V." normalizes to single letters: drop them along with the legal words
    while (words.length > 1 && (LEGAL_SUFFIX_WORDS.has(words[words.length - 1]) || words[words.length - 1].length === 1)) words.pop();
    while (words.length > 1 && LEGAL_SUFFIX_WORDS.has(words[0])) words.shift();
    return words.join(' ');
}

function domainLabel(domain) {
    const labels = String(domain || '').toLowerCase().split('.').filter(Boolean);
    while (labels.length > 1 && PUBLIC_SUFFIX_LABELS.has(labels[labels.length - 1])) labels.pop();
    return labels[labels.length - 1] || '';
}

const emailDomain = (email) => String(email || '').split('@')[1] || '';

function getInternalDomains() {
    const raw = (currentConfig.settings && currentConfig.settings.calendarInternalDomains) || DEFAULT_INTERNAL_DOMAINS;
    return new Set(raw.split(/[\s,;]+/).map(d => d.trim().toLowerCase().replace(/^@/, '')).filter(Boolean));
}

function externalDomains(meeting) {
    const internal = getInternalDomains();
    const domains = new Set();
    [meeting.organizer, ...(meeting.attendees || []).map(a => a.email)].forEach(email => {
        const d = emailDomain(email);
        if (!d || GENERIC_EMAIL_DOMAINS.has(d)) return;
        if ([...internal].some(i => d === i || d.endsWith(`.${i}`))) return;
        domains.add(d);
    });
    return [...domains];
}

function buildCalendarIndex() {
    const accounts = new Map();
    currentConfig.opportunities.forEach(o => {
        const id = o['Account ID'];
        if (!id) return;
        if (!accounts.has(id)) accounts.set(id, { id, name: o['Account Name'] || id, opps: [], hasOpen: false });
        const acc = accounts.get(id);
        if (!acc.opps.some(x => x['Opportunity ID'] === o['Opportunity ID'])) acc.opps.push(o);
        if (isOpenOpportunity(o)) acc.hasOpen = true;
    });
    const contactEmails = new Map();
    const contactDomains = new Map();
    const internal = getInternalDomains();
    for (const [id, data] of Object.entries(currentConfig.accounts || {})) {
        (data.contacts || []).forEach(c => {
            const email = String(c.email || '').trim().toLowerCase();
            if (!email.includes('@')) return;
            contactEmails.set(email, id);
            const d = emailDomain(email);
            if (d && !GENERIC_EMAIL_DOMAINS.has(d) && !internal.has(d)) contactDomains.set(d, id);
        });
    }
    const list = [...accounts.values()].map(a => {
        const core = accountCoreName(a.name);
        return { ...a, core, compact: core.replace(/ /g, '') };
    });
    return { accounts, list, contactEmails, contactDomains };
}

// Best account / opportunity guess for a meeting. `strong` means it can be linked without review.
function suggestCalendarLink(meeting, index, rules) {
    const domains = externalDomains(meeting);
    const emails = [meeting.organizer, ...(meeting.attendees || []).map(a => a.email)].filter(Boolean);
    const text = ` ${calNormalize(`${meeting.summary} ${meeting.location}`)} `;
    let accountId = null;
    let reason = '';
    let strong = false;

    for (const d of domains) {
        if (rules.domains[d] && index.accounts.has(rules.domains[d])) { accountId = rules.domains[d]; reason = 'rule'; strong = true; break; }
    }
    if (!accountId) {
        const hit = emails.map(e => index.contactEmails.get(e)).find(id => id && index.accounts.has(id));
        if (hit) { accountId = hit; reason = 'contact'; strong = true; }
    }
    if (!accountId) {
        const hit = domains.map(d => index.contactDomains.get(d)).find(id => id && index.accounts.has(id));
        if (hit) { accountId = hit; reason = 'contact'; strong = true; }
    }
    const rank = (a, b) => (b.hasOpen - a.hasOpen) || (b.core.length - a.core.length);
    if (!accountId) {
        const byName = index.list.filter(a => a.core.length >= 4 && text.includes(` ${a.core} `)).sort(rank);
        if (byName.length) { accountId = byName[0].id; reason = 'name'; }
    }
    if (!accountId && domains.length) {
        const labels = domains.map(domainLabel).filter(l => l.length >= 3);
        const byDomain = index.list.filter(a => a.compact.length >= 3 && labels.some(l =>
            l === a.compact || (l.length >= 4 && a.compact.startsWith(l)) || (a.compact.length >= 4 && l.startsWith(a.compact))
        )).sort(rank);
        if (byDomain.length) { accountId = byDomain[0].id; reason = 'domain'; }
    }
    if (!accountId) return { accountId: null, oppId: null, reason: '', strong: false, domains };

    // Opportunity: named in the subject, or the only open one of the account
    const opps = index.accounts.get(accountId).opps;
    let oppId = null;
    const named = opps.filter(o => {
        const n = calNormalize(o['Opportunity Name']);
        return n.length >= 6 && text.includes(` ${n} `);
    });
    if (named.length === 1) oppId = named[0]['Opportunity ID'];
    else {
        const open = opps.filter(isOpenOpportunity);
        if (open.length === 1) oppId = open[0]['Opportunity ID'];
    }
    return { accountId, oppId, reason, strong, domains };
}

// =====================================================================================
// Store
// =====================================================================================

function emptyCalendarStore() {
    return { version: 1, lastSync: null, events: {}, rules: { domains: {}, series: {} } };
}

function ensureCalendarStore() {
    if (!currentConfig.calendar || typeof currentConfig.calendar !== 'object') currentConfig.calendar = emptyCalendarStore();
    const c = currentConfig.calendar;
    c.events = c.events || {};
    c.rules = c.rules || {};
    c.rules.domains = c.rules.domains || {};
    c.rules.series = c.rules.series || {};
    return c;
}

function saveCalendarStore() {
    return window.electronAPI.saveFile(currentConfig.directory, CALENDAR_FILE, ensureCalendarStore());
}

// Merge freshly parsed meetings into the store. Decisions (linked / ignored) are never lost.
function mergeCalendarMeetings(parsed, from, to) {
    const store = ensureCalendarStore();
    const index = buildCalendarIndex();
    const seen = new Set();
    const stats = { added: 0, autoLinked: 0, pending: 0, updated: 0, removed: 0 };

    parsed.forEach(m => {
        seen.add(m.key);
        const existing = store.events[m.key];
        if (m.cancelled) {
            if (existing && existing.status === 'linked') existing.cancelled = true;
            else if (existing) { delete store.events[m.key]; stats.removed++; }
            return;
        }
        const fields = {
            uid: m.uid, recurring: m.recurring, summary: m.summary, location: m.location, start: m.start, end: m.end,
            allDay: m.allDay, organizer: m.organizer, attendees: m.attendees.slice(0, 50)
        };
        if (existing) {
            Object.assign(existing, fields);
            delete existing.cancelled;
            if (existing.status === 'pending') {
                const s = suggestCalendarLink(existing, index, store.rules);
                existing.suggestion = s.accountId ? { accountId: s.accountId, oppId: s.oppId, reason: s.reason } : null;
            }
            stats.updated++;
            return;
        }
        const ev = { key: m.key, ...fields, status: 'pending', accountId: null, oppId: null };
        const series = store.rules.series[m.uid];
        if (series && series.status === 'ignored') {
            ev.status = 'ignored';
        } else if (series && series.status === 'linked' && (index.accounts.has(series.accountId))) {
            Object.assign(ev, { status: 'linked', accountId: series.accountId, oppId: series.oppId || null, auto: 'series' });
            stats.autoLinked++;
        } else {
            const s = suggestCalendarLink(ev, index, store.rules);
            if (s.strong) {
                Object.assign(ev, { status: 'linked', accountId: s.accountId, oppId: s.oppId, auto: s.reason });
                stats.autoLinked++;
            } else {
                ev.suggestion = s.accountId ? { accountId: s.accountId, oppId: s.oppId, reason: s.reason } : null;
                stats.pending++;
            }
        }
        store.events[m.key] = ev;
        stats.added++;
    });

    // Meetings deleted from the calendar: drop them unless they were already linked
    const fromMs = from.getTime();
    const toMs = to.getTime();
    const keepIgnoredSince = Date.now() - CALENDAR_KEEP_IGNORED_DAYS * 86400000;
    for (const [key, ev] of Object.entries(store.events)) {
        const t = new Date(ev.start).getTime();
        if (!seen.has(key) && ev.status === 'pending' && t >= fromMs && t <= toMs) { delete store.events[key]; stats.removed++; }
        else if (ev.status === 'ignored' && t < keepIgnoredSince) delete store.events[key];
    }
    store.lastSync = new Date().toISOString();
    return stats;
}

const calendarEvents = () => Object.values(ensureCalendarStore().events);
const linkedMeetings = () => calendarEvents().filter(e => e.status === 'linked' && !e.cancelled);
const pendingMeetings = () => calendarEvents().filter(e => e.status === 'pending');
const meetingsForAccount = (accountId) => linkedMeetings().filter(e => e.accountId === accountId);

// =====================================================================================
// Sync
// =====================================================================================

let calendarSyncing = false;

async function importCalendarText(text, { silent = false } = {}) {
    const now = new Date();
    const from = new Date(startOfDay(now).getTime() - CALENDAR_PAST_DAYS * DAY_MS);
    const to = new Date(startOfDay(now).getTime() + (CALENDAR_FUTURE_DAYS + 1) * DAY_MS);
    if (!/BEGIN:VCALENDAR/i.test(text)) throw new Error(getTranslation('err_calendar_not_ics'));
    const parsed = parseIcsCalendar(text, from, to);
    const stats = mergeCalendarMeetings(parsed, from, to);
    await saveCalendarStore();
    afterCalendarChange();
    const pending = pendingMeetings().length;
    if (!silent || stats.pending > 0 || stats.autoLinked > 0) {
        showToast(getTranslation('toast_calendar_synced', { linked: stats.autoLinked, pending }), 'success', {
            actionLabel: pending ? getTranslation('btn_review') : undefined,
            onAction: pending ? () => openCalendarReview() : undefined,
            duration: 8000
        });
    }
    return stats;
}

async function syncCalendarFromUrl({ silent = false } = {}) {
    const url = currentConfig.settings && currentConfig.settings.calendarIcsUrl;
    if (!url || calendarSyncing || !currentConfig.directory) return;
    calendarSyncing = true;
    updateCalendarSettingsStatus(getTranslation('msg_calendar_syncing'));
    try {
        const res = await window.electronAPI.fetchCalendar(url);
        if (!res || res.error) throw new Error(res ? res.error : 'no response');
        await importCalendarText(res.text, { silent });
    } catch (e) {
        if (!silent) showToast(getTranslation('err_calendar_sync', { error: e.message }), 'error');
        else console.warn('Calendar sync failed:', e.message);
    } finally {
        calendarSyncing = false;
        updateCalendarSettingsStatus();
    }
}

async function importCalendarFile() {
    const res = await window.electronAPI.selectIcsFile();
    if (!res) return;
    if (res.error) { showToast(getTranslation('err_calendar_sync', { error: res.error }), 'error'); return; }
    try {
        await importCalendarText(res.text);
    } catch (e) {
        showToast(getTranslation('err_calendar_sync', { error: e.message }), 'error');
    }
    updateCalendarSettingsStatus();
}

// Called by renderer.js once the data folder is loaded
async function loadCalendarData(dir) {
    currentConfig.calendar = (await window.electronAPI.loadFile(dir, CALENDAR_FILE)) || emptyCalendarStore();
    ensureCalendarStore();
    updateCalendarFollowupButton();
    updateCalendarSettingsStatus();
    if (currentConfig.settings && currentConfig.settings.calendarIcsUrl) {
        setTimeout(() => syncCalendarFromUrl({ silent: true }), 1500);
    }
}

function afterCalendarChange() {
    updateCalendarFollowupButton();
    try { renderOpportunities(); } catch (e) { /* view not ready */ }
    try { refreshFollowupBadge(); } catch (e) { /* view not ready */ }
    const followup = document.getElementById('followup-view');
    if (followup && followup.classList.contains('active') && typeof renderFollowup === 'function') renderFollowup();
}

// =====================================================================================
// Data for other views (History, Follow-up, account map)
// =====================================================================================

function calendarAccountName(accountId) {
    const opp = currentConfig.opportunities.find(o => o['Account ID'] === accountId);
    return (opp && opp['Account Name']) || accountId || '';
}

function calendarOppName(oppId) {
    const opp = oppId && currentConfig.opportunities.find(o => o['Opportunity ID'] === oppId);
    return opp ? opp['Opportunity Name'] : '';
}

// History cards for meetings that already happened
function calendarHistoryItems() {
    const now = Date.now();
    return linkedMeetings().filter(e => new Date(e.start).getTime() <= now).map(e => {
        const opp = e.oppId && currentConfig.opportunities.find(o => o['Opportunity ID'] === e.oppId);
        return {
            type: 'meeting',
            meetingKey: e.key,
            accountId: e.accountId,
            oppId: e.oppId || null,
            oppName: opp ? opp['Opportunity Name'] : calendarAccountName(e.accountId),
            accountName: calendarAccountName(e.accountId),
            stage: opp ? opp['Stage'] : '',
            text: e.summary || getTranslation('label_no_subject'),
            comments: e.location || '',
            date: e.start,
            isActivity: true
        };
    });
}

// Follow-up "upcoming" entries for future meetings within `limit`
function calendarUpcomingItems(today, limit) {
    return linkedMeetings().map(e => ({ e, start: new Date(e.start) }))
        .filter(({ start }) => start >= today && start <= limit)
        .map(({ e, start }) => ({
            type: 'meeting',
            meetingKey: e.key,
            title: e.summary || getTranslation('label_no_subject'),
            due: startOfDay(start),
            start,
            accountId: e.accountId,
            oppId: e.oppId || null,
            name: e.oppId ? calendarOppName(e.oppId) : calendarAccountName(e.accountId)
        }));
}

// Past meetings count as contact with the opportunity (or with every opportunity of the account)
function calendarTouches(touch) {
    const now = new Date();
    const oppsByAccount = {};
    currentConfig.opportunities.forEach(o => {
        (oppsByAccount[o['Account ID']] = oppsByAccount[o['Account ID']] || []).push(o['Opportunity ID']);
    });
    linkedMeetings().forEach(e => {
        if (new Date(e.start) > now) return;
        if (e.oppId) touch(e.oppId, e.start);
        else (oppsByAccount[e.accountId] || []).forEach(id => touch(id, e.start));
    });
}

// =====================================================================================
// UI: review modal
// =====================================================================================

const calendarReview = { tab: 'pending', accountId: null, query: '', focusKey: null };

function formatMeetingDate(iso, allDay) {
    const d = new Date(iso);
    const opts = allDay
        ? { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }
        : { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' };
    return d.toLocaleString(getAppLocale(), opts);
}

function calendarAccountLabel(id) {
    return `${calendarAccountName(id)} (${id})`;
}

function ensureCalendarDatalist() {
    let list = document.getElementById('calendar-accounts-list');
    if (!list) {
        list = document.createElement('datalist');
        list.id = 'calendar-accounts-list';
        document.body.appendChild(list);
    }
    const index = buildCalendarIndex();
    const sorted = index.list.sort((a, b) => (b.hasOpen - a.hasOpen) || a.name.localeCompare(b.name));
    list.innerHTML = sorted.map(a => `<option value="${escapeHtml(`${a.name} (${a.id})`)}"></option>`).join('');
    return index;
}

function accountIdFromLabel(label, index) {
    const m = String(label || '').match(/\(([^()]+)\)\s*$/);
    if (m && index.accounts.has(m[1])) return m[1];
    const n = calNormalize(label);
    const hit = index.list.find(a => calNormalize(a.name) === n);
    return hit ? hit.id : null;
}

function oppOptionsHtml(accountId, selected, index) {
    const acc = accountId && index.accounts.get(accountId);
    const opps = acc ? acc.opps.slice().sort((a, b) => (isOpenOpportunity(b) - isOpenOpportunity(a)) ||
        String(a['Opportunity Name'] || '').localeCompare(String(b['Opportunity Name'] || ''))) : [];
    return `<option value="">${escapeHtml(getTranslation('label_account_only'))}</option>` + opps.map(o => {
        const id = o['Opportunity ID'];
        const closed = isOpenOpportunity(o) ? '' : ` · ${o['Stage'] || ''}`;
        return `<option value="${escapeHtml(id)}" ${id === selected ? 'selected' : ''}>${escapeHtml(o['Opportunity Name'] || id)}${escapeHtml(closed)}</option>`;
    }).join('');
}

window.openCalendarReview = (options = {}) => {
    calendarReview.tab = options.tab || (options.accountId ? 'linked' : 'pending');
    calendarReview.accountId = options.accountId || null;
    calendarReview.focusKey = options.focusKey || null;
    calendarReview.query = '';
    const search = document.getElementById('calendar-review-search');
    if (search) search.value = '';
    renderCalendarReview();
    document.getElementById('calendar-review-modal').classList.remove('hidden');
};

function renderCalendarReview() {
    const store = ensureCalendarStore();
    const index = ensureCalendarDatalist();
    const all = Object.values(store.events);
    const scope = calendarReview.accountId ? all.filter(e => e.accountId === calendarReview.accountId) : all;
    const counts = { pending: 0, linked: 0, ignored: 0 };
    scope.forEach(e => { if (counts[e.status] !== undefined) counts[e.status]++; });

    const title = document.getElementById('calendar-review-title');
    title.textContent = calendarReview.accountId
        ? `${getTranslation('title_calendar_meetings')}: ${calendarAccountName(calendarReview.accountId)}`
        : getTranslation('title_calendar_meetings');
    document.getElementById('calendar-scope-clear').classList.toggle('hidden', !calendarReview.accountId);

    document.querySelectorAll('#calendar-review-tabs [data-tab]').forEach(btn => {
        const tab = btn.dataset.tab;
        btn.classList.toggle('active', tab === calendarReview.tab);
        btn.textContent = `${getTranslation(`calendar_tab_${tab}`)} (${counts[tab]})`;
    });
    document.getElementById('calendar-bulk-actions').classList.toggle('hidden', calendarReview.tab !== 'pending' || !counts.pending);
    const last = store.lastSync ? new Date(store.lastSync).toLocaleString(getAppLocale()) : getTranslation('label_never');
    document.getElementById('calendar-review-sync').textContent = getTranslation('label_calendar_last_sync', { date: last });

    const q = calNormalize(calendarReview.query);
    let rows = scope.filter(e => e.status === calendarReview.tab)
        .filter(e => !q || calNormalize(`${e.summary} ${e.location} ${calendarAccountName(e.accountId || (e.suggestion && e.suggestion.accountId))} ${(e.attendees || []).map(a => a.email).join(' ')}`).includes(q));
    rows.sort((a, b) => calendarReview.tab === 'pending'
        ? (!!b.suggestion - !!a.suggestion) || (new Date(b.start) - new Date(a.start))
        : new Date(b.start) - new Date(a.start));
    const total = rows.length;
    rows = rows.slice(0, CALENDAR_MAX_ROWS);

    const list = document.getElementById('calendar-review-list');
    if (!total) {
        list.innerHTML = `<p class="empty-state">${escapeHtml(getTranslation(calendarReview.tab === 'pending' ? 'calendar_empty_pending' : 'calendar_empty'))}</p>`;
        return;
    }
    const reasonLabel = (r) => getTranslation(`calendar_reason_${r}`);
    list.innerHTML = rows.map(e => {
        const accountId = e.status === 'pending' ? (e.suggestion && e.suggestion.accountId) : e.accountId;
        const oppId = e.status === 'pending' ? (e.suggestion && e.suggestion.oppId) : e.oppId;
        const domains = externalDomains(e);
        const people = (e.attendees || []).length;
        const meta = [
            e.location,
            domains.length ? domains.join(', ') : '',
            people ? getTranslation('label_attendees_count', { count: people }) : '',
            e.recurring ? getTranslation('label_recurring') : ''
        ].filter(Boolean).join(' · ');
        const hint = e.status === 'pending' && e.suggestion
            ? `<span class="calendar-reason">${escapeHtml(reasonLabel(e.suggestion.reason))}</span>`
            : (e.auto ? `<span class="calendar-reason">${escapeHtml(getTranslation('calendar_auto_linked'))}</span>` : '');
        const actions = e.status === 'pending'
            ? `<button class="primary-btn small" data-act="link">${getTranslation('btn_link')}</button>
               <button class="secondary-btn small" data-act="ignore">${getTranslation('btn_ignore')}</button>`
            : e.status === 'linked'
                ? `<button class="secondary-btn small" data-act="save">${getTranslation('btn_save')}</button>
                   <button class="secondary-btn small" data-act="unlink">${getTranslation('btn_unlink')}</button>`
                : `<button class="secondary-btn small" data-act="restore">${getTranslation('btn_restore')}</button>`;
        const editable = e.status !== 'ignored';
        return `
            <div class="calendar-row${e.cancelled ? ' cancelled' : ''}" data-key="${escapeHtml(e.key)}">
                <div class="calendar-row-main">
                    <div class="calendar-when">${escapeHtml(formatMeetingDate(e.start, e.allDay))}</div>
                    <div class="calendar-subject">${escapeHtml(e.summary || getTranslation('label_no_subject'))} ${hint}</div>
                    <div class="calendar-meta sub-text">${escapeHtml(meta)}</div>
                </div>
                ${editable ? `
                <div class="calendar-row-link">
                    <input class="form-input calendar-account-input" list="calendar-accounts-list" placeholder="${escapeHtml(getTranslation('placeholder_pick_account'))}"
                        value="${accountId ? escapeHtml(calendarAccountLabel(accountId)) : ''}">
                    <select class="form-input calendar-opp-select" ${accountId ? '' : 'disabled'}>${oppOptionsHtml(accountId, oppId, index)}</select>
                    ${e.recurring ? `<label class="followup-check calendar-series"><input type="checkbox" class="calendar-series-cb" checked> ${escapeHtml(getTranslation('label_apply_series'))}</label>` : ''}
                </div>` : `<div class="calendar-row-link sub-text">${accountId ? escapeHtml(calendarAccountLabel(accountId)) : ''}</div>`}
                <div class="calendar-row-actions">${actions}</div>
            </div>`;
    }).join('') + (total > rows.length ? `<p class="sub-text">${escapeHtml(getTranslation('calendar_more_rows', { count: total - rows.length }))}</p>` : '');

    list.querySelectorAll('.calendar-row').forEach(row => bindCalendarRow(row, index));
    if (calendarReview.focusKey) {
        const target = [...list.querySelectorAll('.calendar-row')].find(r => r.dataset.key === calendarReview.focusKey);
        calendarReview.focusKey = null;
        if (target) requestAnimationFrame(() => {
            target.scrollIntoView({ block: 'center' });
            target.classList.add('history-target');
            setTimeout(() => target.classList.remove('history-target'), 2500);
        });
    }
}

function bindCalendarRow(row, index) {
    const key = row.dataset.key;
    const input = row.querySelector('.calendar-account-input');
    const select = row.querySelector('.calendar-opp-select');
    if (input) {
        input.addEventListener('change', () => {
            const id = accountIdFromLabel(input.value, index);
            select.innerHTML = oppOptionsHtml(id, null, index);
            select.disabled = !id;
            input.classList.toggle('invalid', !!input.value && !id);
        });
    }
    row.querySelectorAll('[data-act]').forEach(btn => {
        btn.onclick = () => {
            const seriesCb = row.querySelector('.calendar-series-cb');
            const series = !!(seriesCb && seriesCb.checked);
            const act = btn.dataset.act;
            if (act === 'link' || act === 'save') {
                const accountId = accountIdFromLabel(input.value, index);
                if (!accountId) {
                    input.classList.add('invalid');
                    showToast(getTranslation('err_pick_account'), 'error');
                    input.focus();
                    return;
                }
                linkMeeting(key, accountId, select.value || null, series);
            } else if (act === 'ignore') {
                ignoreMeeting(key, series);
            } else if (act === 'unlink') {
                unlinkMeeting(key, series);
            } else if (act === 'restore') {
                restoreMeeting(key, series);
            }
        };
    });
}

function seriesKeys(ev, series) {
    if (!series || !ev.recurring) return [ev.key];
    return calendarEvents().filter(e => e.uid === ev.uid && (e.status === ev.status || e.key === ev.key)).map(e => e.key);
}

// Remember the customer's email domains for this account (unless already mapped elsewhere)
function learnDomains(ev, accountId) {
    const rules = ensureCalendarStore().rules;
    externalDomains(ev).forEach(d => {
        if (!rules.domains[d]) rules.domains[d] = accountId;
    });
}

async function commitCalendarChange() {
    await saveCalendarStore();
    renderCalendarReview();
    afterCalendarChange();
}

function linkMeeting(key, accountId, oppId, series) {
    const store = ensureCalendarStore();
    const ev = store.events[key];
    if (!ev) return;
    seriesKeys(ev, series).forEach(k => {
        const e = store.events[k];
        Object.assign(e, { status: 'linked', accountId, oppId, suggestion: null });
        delete e.auto;
    });
    if (series && ev.recurring) store.rules.series[ev.uid] = { status: 'linked', accountId, oppId };
    learnDomains(ev, accountId);
    // Other pending meetings with the same customer domain can now be linked too
    const index = buildCalendarIndex();
    let extra = 0;
    pendingMeetings().forEach(e => {
        const s = suggestCalendarLink(e, index, store.rules);
        if (s.strong) {
            Object.assign(e, { status: 'linked', accountId: s.accountId, oppId: s.oppId, auto: s.reason, suggestion: null });
            extra++;
        }
    });
    if (extra) showToast(getTranslation('toast_calendar_auto_more', { count: extra }), 'success');
    return commitCalendarChange();
}

function ignoreMeeting(key, series) {
    const store = ensureCalendarStore();
    const ev = store.events[key];
    if (!ev) return;
    seriesKeys(ev, series).forEach(k => { store.events[k].status = 'ignored'; });
    if (series && ev.recurring) store.rules.series[ev.uid] = { status: 'ignored' };
    return commitCalendarChange();
}

function unlinkMeeting(key, series) {
    const store = ensureCalendarStore();
    const ev = store.events[key];
    if (!ev) return;
    const index = buildCalendarIndex();
    seriesKeys(ev, series).forEach(k => {
        const e = store.events[k];
        Object.assign(e, { status: 'pending', accountId: null, oppId: null });
        delete e.auto;
        const s = suggestCalendarLink(e, index, { domains: {}, series: {} });
        e.suggestion = s.accountId ? { accountId: s.accountId, oppId: s.oppId, reason: s.reason } : null;
    });
    if (ev.recurring) delete store.rules.series[ev.uid];
    // Stop auto-linking this customer's domains to the account
    externalDomains(ev).forEach(d => { if (store.rules.domains[d] === ev.accountId || !ev.accountId) delete store.rules.domains[d]; });
    return commitCalendarChange();
}

function restoreMeeting(key, series) {
    const store = ensureCalendarStore();
    const ev = store.events[key];
    if (!ev) return;
    const index = buildCalendarIndex();
    seriesKeys(ev, series).forEach(k => {
        const e = store.events[k];
        e.status = 'pending';
        const s = suggestCalendarLink(e, index, store.rules);
        e.suggestion = s.accountId ? { accountId: s.accountId, oppId: s.oppId, reason: s.reason } : null;
    });
    if (ev.recurring) delete store.rules.series[ev.uid];
    return commitCalendarChange();
}

function confirmAllSuggestions() {
    const store = ensureCalendarStore();
    const scope = pendingMeetings().filter(e => e.suggestion && (!calendarReview.accountId || e.suggestion.accountId === calendarReview.accountId));
    scope.forEach(e => {
        Object.assign(e, { status: 'linked', accountId: e.suggestion.accountId, oppId: e.suggestion.oppId || null, suggestion: null });
        learnDomains(e, e.accountId);
    });
    if (!scope.length) return;
    showToast(getTranslation('toast_calendar_confirmed', { count: scope.length }), 'success');
    store.lastBulk = new Date().toISOString();
    return commitCalendarChange();
}

function ignoreUnsuggested() {
    const scope = pendingMeetings().filter(e => !e.suggestion);
    scope.forEach(e => { e.status = 'ignored'; });
    if (!scope.length) return;
    showToast(getTranslation('toast_calendar_ignored', { count: scope.length }));
    return commitCalendarChange();
}

// =====================================================================================
// UI: settings, follow-up button, wiring
// =====================================================================================

function updateCalendarFollowupButton() {
    const btn = document.getElementById('calendar-review-btn');
    if (!btn) return;
    const pending = currentConfig.calendar ? pendingMeetings().length : 0;
    const badge = btn.querySelector('.calendar-pending-badge');
    if (badge) {
        badge.textContent = pending;
        badge.classList.toggle('hidden', pending === 0);
    }
}

function updateCalendarSettingsStatus(message) {
    const el = document.getElementById('calendar-sync-status');
    if (!el) return;
    if (message) { el.textContent = message; return; }
    const store = currentConfig.calendar;
    if (!store || !store.lastSync) { el.textContent = getTranslation('msg_calendar_never_synced'); return; }
    el.textContent = getTranslation('msg_calendar_status', {
        date: new Date(store.lastSync).toLocaleString(getAppLocale()),
        linked: linkedMeetings().length,
        pending: pendingMeetings().length
    });
}

async function saveCalendarSettings() {
    const urlInput = document.getElementById('calendar-ics-url');
    const domainsInput = document.getElementById('calendar-internal-domains');
    let url = urlInput.value.trim().replace(/^webcal:\/\//i, 'https://');
    if (url && !/^https:\/\//i.test(url)) {
        showToast(getTranslation('err_calendar_url'), 'error');
        return false;
    }
    urlInput.value = url;
    const data = {
        calendarIcsUrl: url,
        calendarInternalDomains: domainsInput.value.trim() || DEFAULT_INTERNAL_DOMAINS
    };
    currentConfig.settings = { ...(currentConfig.settings || {}), ...data };
    await window.electronAPI.saveSettings(data);
    return true;
}

if (typeof document !== 'undefined') (() => {
    const urlInput = document.getElementById('calendar-ics-url');
    const domainsInput = document.getElementById('calendar-internal-domains');
    window.electronAPI.getSettings().then(settings => {
        if (urlInput) urlInput.value = (settings && settings.calendarIcsUrl) || '';
        if (domainsInput) domainsInput.value = (settings && settings.calendarInternalDomains) || DEFAULT_INTERNAL_DOMAINS;
    });
    const toggle = document.getElementById('calendar-url-toggle');
    if (toggle) toggle.onclick = () => { urlInput.type = urlInput.type === 'password' ? 'text' : 'password'; };
    [urlInput, domainsInput].forEach(el => el && el.addEventListener('change', saveCalendarSettings));

    const syncBtn = document.getElementById('calendar-sync-btn');
    if (syncBtn) syncBtn.onclick = async () => {
        if (!(await saveCalendarSettings())) return;
        if (!urlInput.value) { showToast(getTranslation('err_calendar_no_url'), 'error'); return; }
        syncCalendarFromUrl();
    };
    const fileBtn = document.getElementById('calendar-import-file-btn');
    if (fileBtn) fileBtn.onclick = importCalendarFile;
    const reviewFromSettings = document.getElementById('calendar-open-review-btn');
    if (reviewFromSettings) reviewFromSettings.onclick = () => openCalendarReview();

    const reviewBtn = document.getElementById('calendar-review-btn');
    if (reviewBtn) reviewBtn.onclick = () => openCalendarReview();

    document.querySelectorAll('#calendar-review-tabs [data-tab]').forEach(btn => {
        btn.onclick = () => { calendarReview.tab = btn.dataset.tab; renderCalendarReview(); };
    });
    const search = document.getElementById('calendar-review-search');
    if (search) search.addEventListener('input', () => { calendarReview.query = search.value; renderCalendarReview(); });
    document.getElementById('calendar-confirm-all-btn').onclick = confirmAllSuggestions;
    document.getElementById('calendar-ignore-rest-btn').onclick = ignoreUnsuggested;
    document.getElementById('calendar-review-refresh-btn').onclick = () => {
        if (currentConfig.settings && currentConfig.settings.calendarIcsUrl) syncCalendarFromUrl();
        else importCalendarFile();
    };
    document.getElementById('calendar-scope-clear').onclick = () => {
        calendarReview.accountId = null;
        renderCalendarReview();
    };
    document.getElementById('close-calendar-review-btn').onclick = () => {
        document.getElementById('calendar-review-modal').classList.add('hidden');
    };
})();

// Exposed for tests (Node)
if (typeof module !== 'undefined') {
    module.exports = { parseIcsCalendar, expandRrule, parseRrule, nthWeekdayOfMonth, accountCoreName, domainLabel, suggestCalendarLink, calNormalize };
}
