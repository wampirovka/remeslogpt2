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
- Vratka ze zakázky musí odkazovat na konkrétní původní řádek spotřeby; databáze hlídá, aby součet vratek nepřekročil množství původního výdeje.
- Vratka obnovuje přesnou původní nákladovou hodnotu spotřebovaného množství. Při částečných vratkách se poslední vratka dorovná o případný haléřový rozdíl, takže celková vrácená hodnota odpovídá původnímu výdeji.
- Všechny tabulky mají zapnuté a vynucené tenant RLS; zápisy jsou auditované v transakci.

## Oprávnění
- `stock.view`: zobrazit sklad.
- `stock.manage`: spravovat katalog materiálu.
- `stock.receive`: přijímat nákupní položky.
- `stock.consume`: vydávat materiál do spotřeby.
- `stock.return`: vracet materiál ze zakázky.
- `stock.adjust`: inventurní/ opravné pohyby; OWNER/ADMIN a MANAGER je mohou provádět podle firemních oprávnění.

## Záměrné hranice V1
- Zatím je v UI jeden výchozí sklad; převody mezi sklady a rezervace budou další etapou.
- Oceňování V1 používá pohyblivý vážený průměr v CZK. Nákupní doklad ani jeho měna/DPH se automaticky nepřevádí na interní ocenění. Při příjmu lze zadat celkovou interní oceňovací hodnotu právě přijímaného množství v CZK; bez ní je příjem neoceněný.\n- Databázový trigger atomicky aktualizuje projekci `stock_valuation_balances` a ukládá nákladový snapshot přímo do neměnného řádku skladového pohybu. Spotřeba i výdej ze skladu přebírají aktuální vážený průměr. Vratka se oceňuje průměrem dostupného skladu; pokud ocenění není úplné nebo sklad nemá kladný zůstatek, zůstává vratka neoceněná.\n- Historické zásoby existující při zavedení ocenění jsou označeny jako neúplně oceněné. Ocenění se samo neopraví pouhým přijetím dalšího oceněného nákupu; neúplný zůstatek musí být vyčerpán na nulu a znovu založen oceněnými příjmy.\n- Oceňovací částka je interní náklad v CZK, nikoli výpočet DPH, daňová uznatelnost ani finanční pohyb. Základ (hrubý/čistý) musí určit firma při zadání částky. Tím se brání falešné přesnosti u zahraničních dokladů a firem s různým režimem DPH.
- Historické vratky vytvořené před zavedením vazby na původní výdej zůstávají nepropojené. U daného materiálu se proto nové vratky do vyřešení historické vazby nenabízejí; přehled nákladů je označí jako neúplný.
- Inventurní korekce jsou dostupné na stránce skladu. Každá korekce vyžaduje důvod, vytváří neměnný pohyb a auditní událost. Inventurní příjem může nést volitelné interní ocenění v CZK; inventurní výdej přebírá vážený průměr a nesmí vytvořit záporný stav. Vratky dodavateli zůstávají samostatným budoucím workflow.
- Skladový příjem nepovažuje materiál automaticky za spotřebovaný ani přiřazený k zakázce.
