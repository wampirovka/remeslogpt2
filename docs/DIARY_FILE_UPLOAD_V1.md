# Bezpečný upload příloh deníku – implementace V1

## Rozsah

První serverový upload cílí na jednotlivé přílohy zápisů stavebního deníku. Používá lokální privátní filesystem adaptér a nepublikuje storage key ani přímou cestu.

## Implementováno

- POST route `/api/jobs/[id]/diary/[entryId]/attachments`, Node.js runtime.
- Ověření aktivního členství a oprávnění `jobs.diary.create`.
- Ověření, že zápis patří do aktivní zakázky stejné firmy a uživatel má k zakázce přístup.
- Limit 20 MiB na soubor.
- Povolené formáty JPEG, PNG, WebP a PDF; ověřuje se signatura obsahu a soulad MIME typu i přípony.
- Název souboru se ukládá jen jako normalizované metadata. Storage key tvoří UUID firmy a souboru.
- SHA-256 se počítá serverem.
- Binární soubor se uloží mimo veřejný adresář s oprávněními privátního filesystem adaptéru.
- Záznam File, FileAttachment a auditní událost se zapisují v jedné databázové transakci. Při chybě transakce se nový fyzický soubor uklidí.
- Deník zobrazuje přílohy a nabízí autorizované stažení přes interní route.
- OWNER/ADMIN mohou přílohu odstranit; operace se audituje. Pokud soubor nemá další přílohy, označí se jako smazaný a fyzický objekt se odstraní.

## Záměrná omezení

- Jeden soubor na jeden požadavek; hromadný upload zatím není podporován.
- Upload zatím přijímá data přes `request.formData()`, proto je vhodný pro limit 20 MiB, ale před výrazným navýšením limitu bude potřeba přejít na streamované zpracování.
- Není implementována antivirová kontrola ani generování bezpečných náhledů.
- Přílohy mají zákaznickou viditelnost ve výchozím stavu vypnutou.
- Offline upload a synchronizace zůstávají mimo tento krok.
- Při selhání fyzického odstranění zůstane soubor v databázi označen jako smazaný a není dostupný přes download route; úklid osiřelých objektů bude řešen samostatnou údržbovou úlohou.

## Provozní konfigurace

Na serveru je nutné nastavit `FILE_STORAGE_ROOT` na absolutní cestu mimo veřejný webroot, například `/srv/remeslo/private-files`. Aplikační OS uživatel musí mít právo do této složky zapisovat. Složka musí být zahrnuta do záloh. Bez této konfigurace upload selže bezpečně.

## 7. Náhledy a správa metadat příloh

- Pro JPEG, PNG a WebP je k dispozici samostatná autorizovaná preview route. PDF se nikdy nevkládá jako inline náhled.
- Náhled znovu ověřuje aktivní členství, tenant, přístup k zakázce, stav souboru a lokálního poskytovatele úložiště.
- Náhled vrací pouze povolené rastrové MIME typy, `nosniff`, restriktivní CSP a soukromé cache hlavičky.
- Odkaz na původní soubor zůstává samostatný a používá download route.
- OWNER/ADMIN s oprávněním `jobs.diary.edit` mohou měnit popisek, pořadí a příznak viditelnosti pro zákazníka. Změny jsou auditované.
- Příznak `customer_visible` je pouze připravený publikační přepínač. Zákaznický portál zatím není implementován a žádná veřejná cesta tyto soubory nezpřístupňuje.
- Pořadí je číselné (`sort_order`); menší hodnota se zobrazuje dříve. Při shodě rozhoduje čas vytvoření.