"""Synchronize the marketplace calendar from the official Eventi e Fiere page."""
import argparse
import datetime as dt
import html
import json
from pathlib import Path
import re
import tempfile
import unicodedata
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

SOURCE = "https://www.eventiefiere.com/"
TARGET = Path(__file__).resolve().parents[1] / "data" / "official-fairs.json"
MONTHS = "GEN FEB MAR APR MAG GIU LUG AGO SET OTT NOV DIC".split()
DATE = re.compile(r"(\d{1,2})(?:\s*[-–—]\s*(\d{1,2}))?")
HOURS = re.compile(r"\b([01]?\d|2[0-3]):([0-5]\d)\s*[-–—]\s*([01]?\d|2[0-3]):([0-5]\d)\b")


def plain(value):
    return " ".join(html.unescape(re.sub(r"<[^>]*>", " ", value)).split())


def required(pattern, markup):
    match = re.search(pattern, markup, re.S)
    if not match:
        raise ValueError(f"Struttura del calendario non riconosciuta ({pattern})")
    return match


def parse_calendar(markup):
    section = required(r'<section\b[^>]*\bid="eventi"[^>]*>(.*?)</section>', markup)[1]
    first, last = required(r'CALENDARIO\s+(\d{4})(?:\s*[-–—]\s*(\d{4}))?', section).groups()
    first_year, last_year = int(first), int(last or first)
    if last_year not in (first_year, first_year + 1):
        raise ValueError("Intervallo annuale ambiguo nel calendario")
    cards = re.findall(r'<article\b[^>]*\bclass="posterCard"[^>]*>(.*?)</article>', section, re.S)
    if not cards:
        raise ValueError("Il calendario ufficiale non contiene schede riconosciute")
    events = []
    previous_month = None
    current_year = first_year
    for card in cards:
        day_text, month_text = required(
            r'<div\b[^>]*class="miniDate[^"]*"[^>]*>\s*<strong>(.*?)</strong>\s*<span>(.*?)</span>', card
        ).groups()
        month, *year = plain(month_text).upper().split()
        month_number = MONTHS.index(month) + 1
        if year:
            current_year = int(year[0])
        elif previous_month is not None and month_number < previous_month:
            current_year += 1
        previous_month = month_number
        if current_year not in (first_year, last_year):
            raise ValueError("Anno fuori dall’intervallo ufficiale")
        period = DATE.fullmatch(plain(day_text))
        if not period:
            raise ValueError(f"Date non riconosciute: {plain(day_text)}")
        start = dt.date(current_year, month_number, int(period[1]))
        end = dt.date(current_year, month_number, int(period[2] or period[1]))
        if not 0 <= (end-start).days <= 1:
            raise ValueError(f"Intervallo inatteso: {start} – {end}")
        days = [start + dt.timedelta(days=i) for i in range((end-start).days + 1)]
        if any(day.weekday() < 5 for day in days):
            raise ValueError(f"Data non di sabato o domenica: {start}")
        title = plain(required(r'<h3\b[^>]*>(.*?)</h3>', card)[1])
        name = title.split(" · ", 1)[0].strip()
        slug = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower()
        slug = re.sub(r"[^a-z0-9]+", "-", slug).strip("-")
        visitor = re.search(r"Per i visitatori\s*</strong>\s*<p>(.*?)</p>", card, re.S)
        hours = HOURS.search(plain(visitor[1])) if visitor else None
        events.append({
            "id": f"{start}-{slug}", "name": name, "days": [day.isoformat() for day in days],
            "hours": f"{int(hours[1]):02}:{hours[2]}–{int(hours[3]):02}:{hours[4]}" if hours else None,
        })
    if len({event["id"] for event in events}) != len(events):
        raise ValueError("Calendario ambiguo: eventi duplicati")
    return sorted(events, key=lambda event: event["days"][0])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--html", type=Path, help="File HTML locale per il collaudo")
    parser.add_argument("--output", type=Path, default=TARGET)
    args = parser.parse_args()
    if args.html:
        markup = args.html.read_text(encoding="utf-8")
    else:
        with urlopen(Request(SOURCE, headers={"User-Agent": "Eventi-e-Fiere-Market/1.0"}), timeout=20) as response:
            if response.geturl().rstrip("/") != SOURCE.rstrip("/"):
                raise ValueError("Destinazione inattesa durante il download del calendario")
            raw = response.read(5_000_001)
            if len(raw) > 5_000_000:
                raise ValueError("Pagina ufficiale troppo grande")
            markup = raw.decode("utf-8")
    today = dt.datetime.now(ZoneInfo("Europe/Rome")).date().isoformat()
    events = [event for event in parse_calendar(markup) if event["days"][-1] >= today]
    content = json.dumps({"source": SOURCE + "#eventi", "events": events}, ensure_ascii=False, indent=2) + "\n"
    if args.output.exists() and args.output.read_text(encoding="utf-8") == content:
        print(f"Calendario invariato: {len(events)} appuntamenti.")
        return
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=args.output.parent, delete=False) as handle:
        handle.write(content)
        filename = Path(handle.name)
    filename.replace(args.output)
    print(f"Calendario aggiornato: {len(events)} appuntamenti.")


if __name__ == "__main__":
    main()
