# Lokální privátní úložiště souborů – V1

## Rozhodnutí

První produkční adaptér Řemesla cílí na vlastní server s persistentním diskem. Binární data nepatří do PostgreSQL ani do veřejného adresáře Next.js.

Konfigurace:

```env
FILE_STORAGE_ROOT="/srv/remeslo/private-files"
```

Adresář musí:
- existovat na trvalém disku serveru, případně jej aplikace smí vytvořit;
- být mimo `public/`, webroot a adresář sdílený statickým webserverem;
- být přístupný pouze OS uživateli aplikace a správcům záloh;
- být zahrnutý do zálohovacího režimu serveru;
- nebýt ručně upravován ani sdílen přes anonymní HTTP/FTP.

Doporučená oprávnění jsou `0700` pro adresáře a `0600` pro soubory. Konkrétní vlastnictví adresáře musí odpovídat uživateli, pod kterým běží Node.js proces.

## Klíče a struktura

Aplikace generuje UUID souboru a vytváří neprůhledný klíč:

`<company_uuid>/<file_uuid>`

Původní název souboru se nikdy nepoužívá jako cesta. Adaptér přijímá pouze UUID v obou segmentech, odmítá absolutní cesty a path traversal a existující objekt nepřepisuje.

## Implementovaný základ

`lib/storage/local-filesystem.ts` poskytuje:
- generování validovaného storage key;
- zápis nového objektu bez možnosti přepsání;
- streamované otevření pro budoucí download route;
- kontrolu existence;
- idempotentní odstranění, které se smí volat až po kontrole databázových referencí.

Adaptér vyžaduje Node.js runtime. Nesmí se volat z Edge runtime.

## Provozní pravidla

1. Nastavit `FILE_STORAGE_ROOT` na absolutní cestu mimo veřejný webroot.
2. Zajistit zálohování souborového adresáře společně s databází. Obnova pouze databáze nebo pouze souborů může vytvořit osiřelé záznamy.
3. Provozní uživatel aplikace nesmí mít práva zapisovat do veřejných assetů.
4. Nikdy nevystavovat `storage_key` jako URL ani nepoužívat statické servírování adresáře.
5. Každé čtení musí projít aplikační autorizací nad firmou, zakázkou a přílohou.
6. Při smazání nejprve odpojit přílohu a auditovat změnu; fyzické mazání provést až po ověření, že soubor nemá žádné další reference.

## Co zatím není hotové

Tento adaptér sám o sobě nezpřístupňuje upload ani download. Chybí HTTP endpointy, kontrola skutečného formátu, hashování, limity, antivirová kontrola, cleanup stagingu, uživatelské rozhraní a automatické testy. Do jejich dokončení nelze přílohy považovat za provozně dostupnou funkci.

## Budoucí cloud

Databázový `storage_provider` ponechává prostor pro další S3-kompatibilní adaptér. Přechod na cloud nebude vyžadovat změnu doménových vazeb příloh; bude vyžadovat řízenou migraci objektů a ověření checksumů.
