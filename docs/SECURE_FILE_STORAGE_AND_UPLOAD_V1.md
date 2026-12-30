# Bezpečné soubory a fotografie – návrh V1

Stav: architektonický návrh s implementovaným databázovým základem, lokálním privátním filesystem adaptérem a prvním upload/download tokem pro stavební deník. Aktuální implementační rozsah a omezení shrnuje `docs/DIARY_FILE_UPLOAD_V1.md`.

## 1. Cíl a hranice

První použití jsou fotografie a dokumenty připojené k zápisu stavebního deníku. Řešení musí být znovupoužitelné pro zakázky, zákazníky, nabídky, faktury a zákaznický portál.

Požadavky:

- soubory nejsou veřejně dostupné přes trvalou URL;
- každý přístup ověřuje aktivní firmu, členství a oprávnění k nadřazenému záznamu;
- binární data jsou oddělena od PostgreSQL;
- podporujeme cloudové i vlastní úložiště bez vazby aplikační logiky na konkrétního dodavatele;
- upload musí být bezpečný, omezený velikostí a typem, odolný proti opakování požadavku;
- metadata, připojení k záznamu a audit se mění transakčně;
- smazání přílohy nesmí nepozorovaně zničit soubor používaný jiným záznamem.

## 2. Doporučená architektura

### Storage provider abstraction

Aplikační vrstva používá rozhraní, nikoli přímo SDK dodavatele:

- `createUploadTarget` – vytvoří krátkodobý cíl pro upload nebo zvolí serverový stream;
- `verifyObject` – ověří existenci, velikost a dostupná metadata uloženého objektu;
- `openRead` – poskytne stream pro autorizované stažení;
- `deleteObject` – odstraní objekt až po kontrole referencí;
- `copyObject` / `moveObject` – případná interní operace pro karanténu a finalizaci.

Konfigurace firmy nebo platformy určí provider a jeho konfiguraci. Tajné klíče zůstávají pouze na serveru. Do databáze se ukládá identifikátor provideru a neprůhledný storage key, nikoli přístupové URL ani tajné údaje.

### Podporované cílové adaptéry

1. **Vlastní server:** privátní adresář mimo veřejný web root, bez přímého statického servírování. Přístup výhradně přes autorizovanou aplikační route.
2. **Cloud / S3-kompatibilní storage:** privátní bucket, blokovaný public access, šifrování v klidu a krátkodobé podepsané upload/download požadavky. Konkrétního dodavatele vybereme až podle hostingu a ceny.

Stejná aplikační pravidla platí pro oba adaptéry. Nesmí se ukládat absolutní lokální cesta jako identita souboru.

## 3. Upload flow

1. Klient požádá o zahájení uploadu a předá cílový zápis, název souboru, deklarovaný MIME typ a velikost.
2. Server ověří přihlášení, aktivní membership, oprávnění `jobs.diary.create` nebo samostatné oprávnění pro připojení souboru a přístup k zakázce.
3. Server ověří povolený typ a limit velikosti, vytvoří záznam souboru ve stavu `pending` a vrátí krátkodobý upload cíl.
4. Klient nahraje data do privátního staging prostoru. Cíl je jednorázový nebo omezený na konkrétní objekt a krátkou dobu.
5. Dokončovací požadavek serverově ověří objekt ve storage. Klientem deklarovaný MIME typ, velikost ani checksum se nepovažují za důvěryhodné.
6. Server ověří skutečnou velikost, vypočítá SHA-256 při streamovaném čtení nebo důvěryhodným storage mechanismem a ověří skutečný formát souboru podle obsahu.
7. Po úspěšné validaci se objekt přesune/povýší do finálního privátního prostoru, záznam přejde do stavu `ready` a vznikne `FileAttachment` spolu s auditní událostí.
8. Nedokončené uploady se po časovém limitu uklidí. Opakované dokončení stejného uploadu musí být idempotentní.

Upload a připojení k deníku nesmí vytvořit přílohu v jiné firmě ani k jiné zakázce. Cílový záznam se znovu ověří při dokončení, ne pouze při zahájení.

## 4. Download flow

- Klient žádá o stažení přes interní route s ID souboru nebo přílohy, nikdy ne přes veřejný storage key.
- Server ověří tenant, aktivní membership, oprávnění a viditelnost nadřazeného záznamu.
- Pro deník se ověří přístup k příslušné zakázce stejným pravidlem jako u zobrazení deníku.
- Pro zákaznický portál bude později vyžadováno explicitní zveřejnění konkrétní přílohy zákazníkovi; samotná existence přílohy neznamená zákaznickou viditelnost.
- Cloud může po autorizaci vrátit krátkodobou podepsanou URL. Vlastní storage vrací stream přes aplikační route.
- Odpovědi nastaví bezpečný `Content-Disposition`, `X-Content-Type-Options: nosniff` a soukromé cache hlavičky. Aktivní obsah se nesmí vykreslovat jako důvěryhodný HTML.

## 5. Validace a bezpečnost

### První povolené typy

- fotografie: JPEG, PNG, WebP;
- dokumenty: PDF;
- SVG, HTML, XML, ZIP, spustitelné soubory a makro dokumenty se v první verzi nepovolují.

Přípona, MIME hlavička a skutečný obsah musí souhlasit. Nepoužívat klientský název jako storage key. Název souboru se normalizuje a ukládá jen jako zobrazované metadata.

### Limity

Konkrétní limity budou konfigurovatelné. Pro MVP navrhuji limit 20 MiB na jeden soubor a maximálně 20 souborů v jedné dávce. Limity je nutné vynucovat při zahájení i při dokončení uploadu.

### Další ochrany

- rate limit a ochrana proti zahlcení upload endpointů;
- kontrola rozměrů a dekódování obrázku, případně bezpečné vytvoření náhledu;
- ochrana proti path traversal a přepsání existujícího objektu;
- oddělené staging a finální klíče;
- antivirová kontrola jako rozšiřitelný krok; před zákaznickým sdílením má být možné vyžadovat stav `scanned`;
- logovat auditní metadata, ne obsah souboru ani citlivé podepsané URL;
- žádný přístup k souborům pouze na základě znalosti UUID.

## 6. Datový model – návrh rozšíření

Stávající model `File` obsahuje `storage_key`, `mime_type`, `size_bytes`, `sha256`, `taken_at`, `taken_at_source`, `uploaded_at` a `uploaded_by`. `FileAttachment` dnes umí cílit na `DiaryEntry` nebo `PurchaseDocument` a databázový CHECK vyžaduje právě jeden cíl.

Navrhované doplnění:

### File

- `storage_provider` – identifikátor adaptéru;
- `original_filename` – bezpečně normalizovaný zobrazovaný název;
- `status` – `pending`, `ready`, `quarantined`, `rejected`, `deleted`;
- `created_at` / `verified_at`;
- volitelně `width` a `height` pro obrázky.

`storage_key` zůstává neprůhledný, náhodný a unikátní. Soubor se po vytvoření nepřepisuje. Při změně obsahu vznikne nový File.

### FileAttachment

- zachovat vazbu na konkrétní doménový záznam;
- doplnit `created_at`, `created_by`, `caption` a `sort_order`;
- později doplnit explicitní zákaznickou viditelnost, například `customer_visible_at` a `customer_visible_by`, nebo samostatný publikační záznam.

V první migraci nepřidávat polymorfní volný `entity_type/entity_id`. Zachovat silné cizí klíče a CHECK přesně jednoho cíle. Nové cílové typy přidávat explicitními nullable FK a rozšířeným CHECK.

### Mazání a reference

Odstranění přílohy je odpojení vazby a auditní událost. Fyzický objekt se smaže až tehdy, když na něj neodkazuje žádná příloha a uplynula ochranná lhůta. Pro první verzi je vhodnější soft-delete / stav než okamžité fyzické mazání.

## 7. Oprávnění a audit

Navržené permission codes:

- `files.upload` – zahájení uploadu;
- `files.attach` – připojení již nahraného souboru;
- `files.view` – stažení po ověření přístupu k cílovému záznamu;
- `files.detach` – odpojení přílohy.

V první implementaci mohou být tato oprávnění navázána na existující oprávnění deníku, aby se zbytečně nezavedla nová role politika bez potřeby. OWNER/ADMIN mají standardní wildcard pro běžná data firmy. Zákaznický přístup bude samostatná politika a nebude dědit interní firemní oprávnění.

Auditní události: upload zahájen, upload odmítnut, soubor ověřen, připojen k záznamu, stažen (volitelně podle citlivosti), odpojen a fyzicky odstraněn.

## 8. Co se nebude dělat v prvním řezu

- veřejné permanentní URL;
- přímé ukládání do `public/` nebo jiné veřejné složky Next.js;
- ukládání binárních dat do PostgreSQL;
- univerzální polymorfní vazba bez FK;
- automatické zpřístupnění fotografií zákazníkovi;
- OCR, automatické třídění a AI analýza dokumentů;
- offline upload bez definované synchronizační fronty a idempotence.

## 9. Implementační pořadí

1. Vybrat provozní storage variantu pro první prostředí a potvrdit její konfiguraci.
2. Doplnit migraci a Prisma modely pro stav, provider a metadata souboru.
3. Implementovat storage interface a jeden adaptér.
4. Implementovat zahájení, upload, ověření a dokončení uploadu.
5. Implementovat autorizované stažení a odpojení.
6. Napojit UI fotografií a dokumentů na stavební deník.
7. Doplnit testy tenant izolace, neoprávněného stažení, falešného MIME typu, překročení limitu, opakovaného dokončení a neúplných uploadů.

## 10. Rozhodnutí o prvním prostředí

Pro první produkční nasazení bylo zvoleno vlastní serverové úložiště s persistentním diskem. Lokální adaptér je implementován v `lib/storage/local-filesystem.ts`; konfigurace používá `FILE_STORAGE_ROOT` a cesta musí být mimo veřejný webroot. Cloudový/S3 adaptér zůstává možným budoucím rozšířením, nikoli součástí první implementace.


## 10. Databázový základ – implementováno v migraci 0012

Větev nyní obsahuje migraci `0012_secure_file_metadata` a odpovídající změnu Prisma modelu.

- `File.storage_provider` identifikuje adaptér bez ukládání přístupových URL; starší záznamy mají bezpečný výchozí identifikátor `legacy`.
- `original_filename` uchovává původní název pouze jako metadata.
- `status` rozlišuje `ready`, `quarantined` a `deleted`; databáze hlídá povolené hodnoty a konzistenci s `deleted_at`.
- `verified_at` umožní zaznamenat serverové ověření objektu.
- `FileAttachment` nyní nese autora připojení, čas, popisek, pořadí a příznak `customer_visible`, který je ve výchozím stavu vypnutý.
- Připojení autora je omezeno složeným cizím klíčem na členství ve stejné firmě.
- Přidané indexy podporují filtrování souborů podle stavu a řazení příloh deníku.

Tato migrace **neimplementuje upload, stahování ani fyzické úložiště**. Záměrně nevybírá lokální disk ani cloud a nevytváří veřejné odkazy. Starší soubory zůstávají označené jako `legacy`; jejich fyzické umístění je nutné ověřit před prvním nasazením upload adaptéru.
