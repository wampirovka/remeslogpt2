# Nákupní doklady a přiřazení materiálu V1

## Rozsah
- Evidence přijatého dokladu dodavatele: dodavatel, číslo dokladu, datum, měna, poznámka a 1–50 položek.
- U položky se ukládá název, množství, jednotka a celková částka položky.
- Součet dokladu se počítá ze součtu položek, nikoli z ručně zadané částky.
- Položky lze rozdělit mezi více zakázek. Každé přiřazení má vlastní množství a částku v měně zdrojového dokladu.
- Přiřazené položky se zobrazují v detailu zakázky pouze uživatelům s oprávněním `purchases.view`.
- OWNER/ADMIN mají standardní wildcard přístup. Role MANAGER dostává přístup k nákupům, přiřazování a všem zakázkám.
- Zápis dokladu i přiřazení je auditován v transakci.

## Ochrana limitů
- Server kontroluje, že součet přiřazeného množství nepřekročí zakoupené množství.
- Server kontroluje, že součet přiřazených částek nepřekročí částku řádku.
- Řádek nákupní položky se při přiřazení zamyká `FOR UPDATE`; databázový trigger navíc vynucuje stejné limity i při souběžných zápisech.
- Aplikační DB role nemá UPDATE ani DELETE nad přiřazeními; v této verzi jsou přiřazení neměnná.

## Důležité rozlišení
- Zaevidovaný nákup není automaticky spotřeba materiálu na zakázce.
- Přiřazení nákupní položky k zakázce je rozdělení nákladu / pořízení pro účely kalkulace zakázky.
- Nejde ještě o skladový příjem, výdej, vratku, přesun ani fyzickou inventuru.
- Stav zásob a skutečná spotřeba budou samostatná další vrstva skladových pohybů.
- Ceny jsou uloženy v měně dokladu. Přepočty měn a DPH/daňové zpracování budou navazující finanční část.
- Přílohy dokladů, OCR a import z faktur jsou mimo V1.

## Oprávnění
- `purchases.view`: zobrazit přijaté doklady a nákladová přiřazení.
- `purchases.create`: vytvořit přijatý nákupní doklad.
- `purchases.allocate`: přiřadit položku dokladu na zakázku.
