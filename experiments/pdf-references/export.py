# Reads a copy of the Zotero database and writes the papers of one library with their
# metadata, the path of their local PDF and of Zotero's own text cache for it.
import json, os, sqlite3, sys
db, library, out = sys.argv[1], int(sys.argv[2]), sys.argv[3]
storage = os.path.expanduser("~/Zotero/storage")
con = sqlite3.connect(f"file:{db}?mode=ro", uri=True)
con.row_factory = sqlite3.Row
def field(item, name):
    row = con.execute("""select v.value from itemData d join fields f on f.fieldID = d.fieldID
        join itemDataValues v on v.valueID = d.valueID where d.itemID = ? and f.fieldName = ?""", (item, name)).fetchone()
    return row["value"] if row else ""
papers = []
rows = con.execute("""select i.itemID, i.key, t.typeName from items i join itemTypes t on t.itemTypeID = i.itemTypeID
    where i.libraryID = ? and t.typeName not in ('attachment', 'note', 'annotation')
    and i.itemID not in (select itemID from deletedItems)""", (library,)).fetchall()
for row in rows:
    creators = [dict(r) for r in con.execute("""select c.lastName, c.firstName from itemCreators ic join creators c on c.creatorID = ic.creatorID
        where ic.itemID = ? order by ic.orderIndex""", (row["itemID"],))]
    pdfs = []
    for a in con.execute("""select i.key, a.path from itemAttachments a join items i on i.itemID = a.itemID
        where a.parentItemID = ? and a.contentType = 'application/pdf' and i.itemID not in (select itemID from deletedItems)""", (row["itemID"],)):
        if not (a["path"] or "").startswith("storage:"): continue
        path = os.path.join(storage, a["key"], a["path"][8:])
        cache = os.path.join(storage, a["key"], ".zotero-ft-cache")
        if os.path.exists(path): pdfs.append({"key": a["key"], "path": path, "ftcache": cache if os.path.exists(cache) else None})
    collections = [r["collectionID"] for r in con.execute("select collectionID from collectionItems where itemID = ?", (row["itemID"],))]
    papers.append({"id": row["itemID"], "key": row["key"], "type": row["typeName"], "title": field(row["itemID"], "title"),
        "date": field(row["itemID"], "date"), "doi": field(row["itemID"], "DOI"), "creators": creators, "pdfs": pdfs, "collections": collections})
names = {r["collectionID"]: r["collectionName"] for r in con.execute("select collectionID, collectionName from collections where libraryID = ?", (library,))}
json.dump({"library": library, "papers": papers, "collections": names}, open(out, "w"), ensure_ascii=False, indent=1)
print(len(papers), "papers,", sum(1 for p in papers if p["pdfs"]), "with a local PDF,", sum(1 for p in papers if any(f["ftcache"] for f in p["pdfs"])), "with Zotero's text cache,", len(names), "collections")
