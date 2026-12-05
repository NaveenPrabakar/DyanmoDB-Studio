import json, re
from playwright.sync_api import sync_playwright
errors=[]; step=[0]
def say(msg): step[0]+=1; print(f"{step[0]:>2}. {msg}")
with sync_playwright() as p:
    b=p.chromium.launch(); pg=b.new_page(viewport={"width":1400,"height":900})
    pg.on("console", lambda m: errors.append(m.text) if m.type=="error" else None)
    pg.on("pageerror", lambda e: errors.append("pageerror: "+str(e)))
    pg.on("dialog", lambda d: d.accept())
    dlg = lambda name: pg.get_by_role("dialog", name=name)
    badge = lambda: pg.locator("div.ml-auto span.rounded-sm").first.inner_text()

    pg.goto("http://127.0.0.1:3995"); pg.wait_for_selector("text=Remember this connection")
    pg.get_by_label("Authentication").select_option("local"); pg.get_by_placeholder("http://localhost:8000").fill("http://127.0.0.1:8003")
    say(f"read-only checked -> 'Allow schema changes' disabled: {pg.get_by_label('Allow schema changes').is_disabled()}")
    pg.get_by_role("button", name="Connect", exact=True).click(); pg.wait_for_selector("text=Remember this connection", state="detached"); pg.wait_for_selector("aside >> text=Users")
    say(f"default connection badge: {badge()!r}; Create table button disabled: {pg.get_by_role('button', name='Create table').is_disabled()}")

    # read/write but schema OFF
    pg.get_by_title("Connections").click(); pg.wait_for_selector("text=Remember this connection")
    pg.get_by_label("Read-only").uncheck()
    say(f"read-only off -> schema checkbox enabled: {pg.get_by_label('Allow schema changes').is_enabled()}, still unchecked: {not pg.get_by_label('Allow schema changes').is_checked()}")
    pg.get_by_role("button", name="Connect", exact=True).click(); pg.wait_for_selector("text=Remember this connection", state="detached"); pg.wait_for_selector("aside >> text=Users")
    pg.locator("aside >> text=Users").dblclick(); pg.wait_for_selector("button:has-text('Details')")
    pg.get_by_role("button", name="Details", exact=True).click(); pg.wait_for_selector("text=Danger zone")
    say(f"read/write, schema off -> badge {badge()!r}; Delete table…/Edit capacity… disabled: {pg.get_by_role('button', name='Delete table…').is_disabled()}/{pg.get_by_role('button', name='Edit capacity…').is_disabled()}; hint shown: {pg.locator('text=Allow schema changes').count() > 0}")
    pg.get_by_role("button", name="Indexes", exact=True).click()
    say(f"Indexes tab: 'Add index…' disabled: {pg.get_by_role('button', name='Add index…').is_disabled()}")

    # schema ON
    pg.get_by_title("Connections").click(); pg.wait_for_selector("text=Remember this connection")
    pg.get_by_label("Allow schema changes").check(); pg.get_by_role("button", name="Connect", exact=True).click(); pg.wait_for_selector("text=Remember this connection", state="detached"); pg.wait_for_selector("aside >> text=Users")
    say(f"schema switch on -> badge {badge()!r}")

    # create table with sort key + GSI
    pg.get_by_role("button", name="Create table").click()
    d = dlg("Create table")
    d.get_by_label("Table name").fill("Orders"); d.get_by_label("Partition key", exact=True).fill("orderId")
    d.get_by_label("Add a sort key").check(); d.get_by_label("Sort key", exact=True).fill("createdAt"); d.get_by_label("Sort key type").select_option("N")
    d.get_by_role("button", name="Add index").click()
    d.get_by_label("Index name").fill("by-customer"); d.get_by_label("Index partition key", exact=True).fill("customerId")
    d.get_by_role("button", name="Create table", exact=True).click()
    pg.wait_for_selector("aside >> text=Orders", timeout=15000); pg.wait_for_selector("main >> text=Orders", timeout=5000)
    say("create table: dialog waited for ACTIVE, 'Orders' is in the tree and open in a tab")
    pg.get_by_role("button", name="Indexes", exact=True).click(); pg.wait_for_selector("tr:has-text('by-customer')")
    say(f"Indexes tab lists by-customer: {pg.locator('tr:has-text(\"by-customer\")').inner_text().split(chr(10))[:1]}")

    # add a second index; watch it go CREATING -> ACTIVE through polling
    pg.get_by_role("button", name="Add index…").click(); d = dlg("Add index to Orders")
    d.get_by_label("Index name").fill("by-status"); d.get_by_label("Index partition key", exact=True).fill("status"); d.get_by_label("Projection").select_option("KEYS_ONLY")
    d.get_by_label("Index partition key", exact=True).fill("createdAt")   # existing attribute -> type locks to Number
    say(f"existing attribute type is locked: {d.get_by_label('Index partition key type').is_disabled()} (value {d.get_by_label('Index partition key type').input_value()})")
    d.get_by_label("Index partition key", exact=True).fill("status")
    d.get_by_role("button", name="Add index", exact=True).click()
    pg.wait_for_selector("tr:has-text('by-status') >> text=CREATING", timeout=6000); say("new index shows CREATING")
    pg.wait_for_selector("tr:has-text('by-status') >> text=ACTIVE", timeout=12000); say("...and flips to ACTIVE on its own (polling)")

    # delete an index with typed confirmation
    pg.get_by_label("Delete index by-status").click(); d = dlg("Delete index by-status")
    btn = d.get_by_role("button", name="Delete index", exact=True)
    d.get_by_role("textbox").fill("nope"); say(f"delete index: wrong name keeps button disabled: {btn.is_disabled()}")
    d.get_by_role("textbox").fill("by-status"); btn.click(); pg.wait_for_selector("tr:has-text('by-status')", state="detached", timeout=5000); say("delete index: exact name works, row gone")

    # details: capacity, ttl, protection
    pg.get_by_role("button", name="Details", exact=True).click()
    pg.get_by_role("button", name="Edit capacity…").click(); d = dlg("Capacity for Orders")
    d.get_by_label("Provisioned").check(); d.get_by_label("Read units").fill("10"); d.get_by_label("Write units").fill("4"); d.get_by_role("button", name="Save").click()
    pg.wait_for_selector("text=Provisioned · 10 read / 4 write", timeout=5000); say("capacity -> Provisioned · 10 read / 4 write")
    pg.get_by_role("button", name="Edit TTL…").click(); d = dlg("Time to live for Orders")
    d.get_by_label("Automatically delete expired items").check(); d.get_by_label("Expiry attribute").fill("expiresAt"); d.get_by_role("button", name="Save").click()
    pg.wait_for_selector("text=On · expiresAt", timeout=5000); say("TTL -> On · expiresAt")
    pg.get_by_role("button", name="Turn on", exact=True).click(); pg.wait_for_selector("dd:has-text('On') >> button:has-text('Turn off')", timeout=5000); say("deletion protection -> On")

    # try deleting while protected
    pg.get_by_role("button", name="Delete table…").click(); d = dlg("Delete table Orders")
    btn = d.get_by_role("button", name="Delete table", exact=True)
    say(f"delete table: button disabled before typing: {btn.is_disabled()}")
    d.get_by_role("textbox").fill("orders"); say(f"delete table: wrong case still disabled: {btn.is_disabled()}")
    d.get_by_role("textbox").fill("Orders"); say(f"delete table: exact name enables it: {btn.is_enabled()}")
    btn.click(); pg.wait_for_selector("text=protected against deletion", timeout=5000); say("protected table: AWS refusal is shown in the dialog, table still there")
    d.get_by_role("button", name="Cancel").click()
    pg.get_by_role("button", name="Turn off", exact=True).click(); pg.wait_for_selector("button:has-text('Turn on')", timeout=5000)
    pg.get_by_role("button", name="Delete table…").click(); d = dlg("Delete table Orders")
    d.get_by_role("textbox").fill("Orders"); d.get_by_role("button", name="Delete table", exact=True).click()
    pg.wait_for_selector("aside >> text=Orders", state="detached", timeout=8000)
    say(f"delete table: gone from tree, tab closed: {pg.locator('main >> text=Orders').count()==0}")
    pg.screenshot(path="/tmp/shot3.png"); b.close()
print("console errors:", errors or "none")
