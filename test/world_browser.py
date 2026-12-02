"""Run with an existing Python Playwright + Chromium. Every request is intercepted."""
import argparse
import json
import mimetypes
from copy import deepcopy
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from playwright.sync_api import sync_playwright, expect

expect.set_options(timeout=15000)

ROOT = Path(__file__).resolve().parents[1]
SITE = "https://pages.invalid/circuit-cookbook/"
BOARD = "https://loopfunder.com/help-build/circuit-cookbook"
DESK = "https://loopfunder.com/api/desk"
MODULE = "https://loopfunder.com/js/world-presence.js"
FAKE = """
export function join(project, {onChange}) {
  window.joins = (window.joins || 0) + 1;
  onChange({enabled:true,count:2,selfKey:'self',visitors:[
    {key:'self',slot:'e005',x:4,y:0},
    {key:'other',slot:'e005',x:4.4,y:.3,handle:'reader'}]});
  return {active:true};
}
export function move(point) {window.focusPoint = point;}
export function leave() {window.leaves = (window.leaves || 0) + 1;}
"""


def run(browser, width):
    ctx = browser.new_context(viewport={"width": width, "height": 900}, reduced_motion="reduce")
    page = ctx.new_page()
    page.set_default_timeout(45000)
    def checkpoint(text):
        print(f"{width}px {text}", flush=True)
    errors, calls, unexpected = [], [], []
    page.on("pageerror", lambda error: errors.append(str(error)))
    base = json.loads((ROOT / "circuits/index.json").read_text())
    # Keep this a representative published index even as new slots fill.
    briefs = {s["id"]: s for s in base["slots"]}
    for id in ["e005", "e014", "e025"]:
        if id not in briefs:
            item = json.loads((ROOT / f"desk/items/{id}.json").read_text())
            briefs[id] = dict(id=id, title=item["title"], detail=item["detail"])
    published = dict(base, slots=list(briefs.values()), circuits=[
        c for c in base["circuits"] if c["id"] not in briefs])
    history = json.loads((ROOT / "test/fixtures/world/timeline.json").read_text())
    activity = {"cursor": "119", "events": [], "live": []}
    offline = False
    seed_only = missing_module = False

    def serve(route):
        url = route.request.url
        if route.request.method != "GET":
            unexpected.append(url)
            return route.abort()
        if url.startswith(SITE):
            path = urlparse(url).path.removeprefix("/circuit-cookbook/") or "index.html"
            if path == "circuits/index.json":
                calls.append("index")
                if seed_only:
                    return route.fulfill(status=404, body="")
                return route.fulfill(json=published)
            if path in ("index.html", "test/phone-layout.html") or path.startswith(("src/", "thumbs/")):
                file = ROOT / path
                if file.is_file():
                    return route.fulfill(body=file.read_bytes(), content_type=mimetypes.guess_type(file)[0])
        if url.startswith(DESK):
            query = parse_qs(urlparse(url).query)
            assert query["project"] == ["circuit-cookbook"]
            action = query["action"][0]
            calls.append(action)
            if action == "board":
                return route.fulfill(json={"project":{"slug":"circuit-cookbook","state":"open"},
                    "items":[dict(item_id=s["id"],title=s["title"],detail=s["detail"],state="open",
                    slot_path="circuits/"+s["id"]+".json", live_agents=0) for s in briefs.values()]})
            if action == "timeline":
                return route.fulfill(json=history)
            if action == "activity":
                return route.abort() if offline else route.fulfill(json=activity)
        if url == MODULE:
            calls.append("module")
            if missing_module:
                return route.abort()
            return route.fulfill(body=FAKE,content_type="text/javascript")
        if url == BOARD + "?claim=e014":
            return route.fulfill(content_type="text/html", body="<title>Local destination fixture</title>")
        unexpected.append(url)
        route.abort()
    ctx.route("**/*", serve)
    try:
        # Keep browser rendering on its normal clock. Advance only the desk poll.
        page.add_init_script("""{
          const interval = window.setInterval.bind(window);
          const cancel = window.clearInterval.bind(window);
          window.setInterval = (callback, delay, ...args) => {
            if (delay !== 15000) return interval(callback, delay, ...args);
            window.pollDrawer = callback;
            return -15000;
          };
          window.clearInterval = id => {
            if (id === -15000) window.pollDrawer = null;
            else cancel(id);
          };
        }""")
        page.goto(SITE)
        card = page.locator("#slot-cards li.slot").filter(has_text=briefs["e005"]["title"])
        link = card.get_by_role("link", name="Claim this spot")
        expect(link).to_have_attribute("href", BOARD + "?claim=e005", timeout=15000)
        expect(card).to_contain_text("starter")
        expect(card).to_contain_text("6 min")
        expect(card.locator("img")).to_have_attribute("src","thumbs/slot-e005.svg")
        link.evaluate("element => element.focus({preventScroll:true})")
        expect(link).to_be_focused()
        expect(card).to_contain_text("How it works")
        for id, tier, minutes in [("e014","standard",15),("e025","showcase",30)]:
            page.locator("#slot-tier").select_option(tier)
            slot = page.locator("#slot-"+id)
            expect(slot).to_contain_text(str(minutes)+" min")
            expect(slot.get_by_role("link")).to_have_attribute("href",BOARD+"?claim="+id)
        page.locator("#slot-tier").select_option("all")
        checkpoint("claim links and all tiers")
        assert "module" not in calls
        page.get_by_label("Show visitors").check()
        expect(page.locator("#people-count")).to_have_text("2 people here")
        expect(card.locator(".visitor-dot")).to_have_count(1)
        link.evaluate("element => element.focus({preventScroll:true})")
        page.wait_for_function("window.focusPoint?.slot === 'e005'")
        page.locator('#cards a[href="#e003"]').click()
        link.evaluate("element => element.focus({preventScroll:true})")
        page.wait_for_function("window.focusPoint?.slot === 'e005'")
        page.locator("#probe").focus()
        page.wait_for_function("window.focusPoint?.slot === 'e003'", timeout=3500)
        page.get_by_label("Show visitors").uncheck()
        expect(card.locator(".visitor-dot")).to_have_count(0)
        page.wait_for_function("window.leaves === 1")

        checkpoint("optional presence")
        def advance():
            page.wait_for_load_state("networkidle")
            page.evaluate("window.pollDrawer()")

        async_state = {"item_id":"e005", "handle":"~wire", "since":"2026-12-01T17:30:00Z"}
        for state in ["claimed", "submitted", "checked", "agreeing"]:
            activity["live"] = [dict(async_state, state=state)]
            advance()
            expect(card).to_have_attribute("data-state",state)
            expect(card).to_contain_text("~wire")
            expect(link).to_have_count(0)
            expect(page.locator("#activity-list")).to_contain_text("~wire")
            assert card.evaluate("e=>getComputedStyle(e).animationName") == "none"
        activity["live"] = []
        advance()
        expect(link).to_have_count(1)
        activity["events"] = [dict(async_state, kind="accepted", seq=120, at=async_state["since"])]
        advance()
        expect(card).to_contain_text("awaiting published recipe")
        added = dict(deepcopy(published["circuits"][0]),id="e005",title="Published arrival",author="~wire")
        published["circuits"] = [*published["circuits"],added]
        published["slots"] = [s for s in published["slots"] if s["id"] != "e005"]
        offline = True
        advance()
        built = page.locator('#cards a[href="#e005"]')
        expect(built).to_contain_text("Placed by ~wire")
        expect(card).to_have_count(0)
        built.click()
        expect(page.locator("#recipe-title")).to_have_text("Published arrival")
        expect(page.locator("#probe")).to_be_visible()
        expect(page.locator("#recipe-title")).to_be_focused()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        checkpoint("activity, publication and circuit bench")
        inventory = page.locator("#cards a").evaluate_all("rows=>rows.map(r=>r.hash)")
        replay = page.get_by_role("link",name="Replay the drawer")
        replay.click()
        panel = page.locator("#replay-panel")
        expect(panel).to_have_attribute("data-ready","true")
        expect(page.locator("#cards a")).to_have_count(0)
        expect(page.get_by_role("button",name="Play",exact=True)).to_be_visible()
        scrub = page.locator("#scrubber")
        scrub.focus()
        scrub.press("ArrowRight")
        expect(page.locator("#cards a")).to_have_count(1)
        for speed in ["4","16","1"]:
            page.locator("#speed").select_option(speed)
        # Inspect both button states in one frame, independent of host load.
        assert page.locator("#play").evaluate("""button => {
          button.click();
          const running = button.textContent;
          button.click();
          return running;
        }""") == "Pause"
        expect(page.locator("#play")).to_have_text("Play")
        scrub.press("End")
        assert page.locator("#cards a").evaluate_all("rows=>rows.map(r=>r.hash)") == inventory
        expect(page.locator("#former-cards li")).to_have_count(0)
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        page.get_by_role("button",name="Return to live").click()
        expect(replay).to_be_focused()
        expect(built).to_have_count(1)
        expect(page.locator("#happening")).to_be_visible()
        replay.click()
        expect(panel).to_have_attribute("data-ready","true")
        assert calls.count("timeline") == 1

        page.goto(SITE+"?replay=1")
        expect(panel).to_have_attribute("data-ready","true")
        expect(page.locator("#cards a")).to_have_count(0)
        checkpoint("replay, history and return to live")
        page.goto(SITE+"test/phone-layout.html")
        expect(page.locator("#status")).to_have_text("PASS", timeout=45000)
        offline = False
        seed_only = missing_module = True
        page.emulate_media(reduced_motion="no-preference")
        page.goto(SITE)
        expect(page.locator("#slot-state")).to_contain_text("Bundled snapshot")
        expect(page.locator("#people-count")).to_be_empty()
        expect(page.locator("#cards a")).to_have_count(3)
        page.wait_for_load_state("networkidle")
        page.evaluate("""() => {
          Object.defineProperty(document,'hidden',{value:true,configurable:true});
          document.dispatchEvent(new Event('visibilitychange'));
        }""")
        assert page.evaluate("window.pollDrawer === null")
        page.evaluate("""() => {
          delete document.hidden;
          document.dispatchEvent(new Event('visibilitychange'));
        }""")
        page.wait_for_function("typeof window.pollDrawer === 'function'")
        page.get_by_role("link", name="Replay the drawer").click()
        page.wait_for_function("document.querySelector('#replay-panel').dataset.ready === 'true' && Number(document.querySelector('#scrubber').value) > 0")
        page.get_by_role("button", name="Return to live").click()
        claim = page.locator("#slot-e014").get_by_role("link",name="Claim this spot")
        claim.focus()
        claim.press("Enter")
        expect(page).to_have_url(BOARD + "?claim=e014")
        checkpoint("seed fallback, optional-module outage, visibility, autoplay and keyboard claim destination")
        assert not errors, errors
        assert not unexpected, unexpected
    finally:
        ctx.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--chromium", help="Existing headless Chromium executable")
    args = parser.parse_args()
    with sync_playwright() as driver:
        for width in [375, 1440]:
            browser = driver.chromium.launch(headless=True, executable_path=args.chromium,
                args=["--single-process", "--in-process-gpu", "--disable-gpu"])
            try:
                run(browser, width)
                print(f"PASS {width}px", flush=True)
            finally:
                browser.close()
