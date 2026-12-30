# Skladová evidence V1

## Rozsah
- Katalog materiálu firmy s názvem a měrnou jednotkou.
- Jeden výchozí sklad firmy; datový model podporuje více skladových lokací.
- Příjem materiálu z konkrétní položky nákupního dokladu, včetně částečného příjmu a kontroly shody měrných jednotek.
- Výdej materiálu do spotřeby na zakázce a vratka nespotřebovaného množství.
- Aktuální skladový stav je výhradně součet neměnných skladových pohybů, nikdy ručně upravované pole.
- Nákup, přiřazení nákupní položky k zakázce a skutečná spotřeba jsou tři oddělené události.

## Databázové invarianty
- Skladové pohyby a jejich řádky jsou append-only; oprava se provádí novým korekčním pohybem.
- Příjem z nákupní položky nemůže překročit objednané množství a jedna položka se váže na jeden katalogový materiál.
- Výdej nemůže vytvořit záporný skladový stav. Zápisy stejného materiálu jsou serializovány zámkem řádku katalogu.
- Vratka ze zakázky nemůže překročit její čistou evidovanou spotřebu daného materiálu.
- Všechny tabulky mají zapnuté a vynucené tenant RLS; zápisy jsou auditované v transakci.

## Oprávnění
- `stock.view`: zobrazit sklad.
- `stock.manage`: spravovat katalog materiálu.
- `stock.receive`: přijímat nákupní položky.
- `stock.consume`: vydávat materiál do spotřeby.
- `stock.return`: vracet materiál ze zakázky.
- `stock.adjust`: inventurní/ opravné pohyby (oprávnění připraveno, UI naváže).

## Záměrné hranice V1
- Zatím je v UI jeden výchozí sklad; převody mezi sklady a rezervace budou další etapou.
- Skladová kniha zatím eviduje množství, ne oceňování zásob. Nákupní ceny a náklady spotřeby se nesmějí odvozovat pouhým součtem příjmů a výdejů. Pro ocenění bude nutné navrhnout konzistentní metodu (např. vážený průměr) a její vazbu na finanční evidenci.
- Inventurní korekce a vratky dodavateli budou samostatné workflow.
- Skladový příjem nepovažuje materiál automaticky za spotřebovaný ani přiřazený k zakázce.
