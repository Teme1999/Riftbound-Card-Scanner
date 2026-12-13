# Riftbound Scanner – koodikatselmus 12.12.2026

[Jatkomittaukset 13.12.2026](scanner-benchmark-2026-12-13.fi.md) vertaavat tunnistusnopeutta samoilla videoruuduilla ja normaalinopeudella toistetuilla kameratallenteilla.

Kohteena oli `develop`-haaran versio `0bb30f7` (sovellus 26.10.3001, julkaisunimi 2026.10.30.1). Mittaukset koskevat tätä työpuuta ja paikallista 1 408 kortin aineistoa. [GitHub-julkaisulla](https://github.com/Teme1999/Riftbound-Card-Scanner/releases/tag/v2026.10.30.1) on oma koontinsa. Asennettua ohjelmaa tai käyttäjän kokoelmaa ei muutettu.

## Korjausten jälkitarkistus 12.12.2026

Alla oleva alkuperäinen katselmus kuvaa versiota `0bb30f7`. Sen rivinumerot, riskit ja lähtömittaukset koskevat tilannetta ennen tämän työpuun korjauksia. Asennettua versiota ei ole päivitetty.

| Mittari | Lähtöversio, Q8 | Korjattu Q8 | Korjattu perusmalli |
| --- | ---: | ---: | ---: |
| Ensimmäisestä oikeasta ehdokkaasta hyväksyntään, mediaani | 2,467 s | 0,467 s | 0,517 s |
| Kortin näyttämisestä hyväksyntään, mediaani | 3,918 s | 1,758 s | 1,903 s |
| Kortin näyttämisestä tallennuksen valmistumiseen, mediaani | Ei mitattu | 1,763 s | 1,908 s |
| Hitain näyttämisestä hyväksyntään kulunut aika | 5,205 s | 2,440 s | 2,478 s |
| Näyttökertoja | 10 | 10 | 5 |

[Toistettava Edge-koe](../scripts/test-playback.mjs) käyttää samoja viittä digitaalista RAD-korttia kuin lähtömittaus. Viimeisessä ajossa molemmat mallit hyväksyivät jokaisen näytetyn painoksen kerran. Q8-mallin näyttämisestä hyväksyntään kulunut mediaaniaika lyheni noin 55 %. Aiemmissa korjausvaiheen ajoissa se oli 1,287 s ja 1,913 s. Ajot tehtiin eri aikaan, ja ajoitus sekä koneen kuormitus vaihtelevat. Eroa ei voi kohdistaa yksittäiseen muutokseen. Fyysisen kameran viive, heijastukset ja epävarmojen korttien odotusaika tarvitsevat erillisen kokeen.

- **Tallennus.** [Uusi tallennuskerros](../src/lib/libraryStorage.js) käyttää yhtä IndexedDB-tapahtumaa ja tarkistaa version ennen kirjoitusta. [Keskeytystesteissä](../tests/library.test.mjs) erä säilyi jokaisen neljän kirjoituksen jälkeen keskeytettäessä ja siirtyi uudelleenyrityksellä kerran. Selainkokeessa vanha viiden foliokortin erä siirtyi, säilyi uudelleenavauksessa ja palautui JSON-tiedostosta. [Käyttöohje](user-guide.md#save-and-restore) kertoo myös varmuuskopion rajat.
- **Tunnistus.** Settisuodatin ei poista painoskilpailijaa varmistuksesta. Yksi luotettava ristiriitainen tekstiluku estää kuvajohtajan hyväksynnän. Uusi selkeä painos vaatii edelleen riippumatonta vahvistusta. Kadonneen OpenCV-vastauksen jälkeen välimuisti säilyy lyhyen odotusrajan yli. Jo käsiteltyjä kameraruutuja ei syötetä mallille uudelleen. Rajaus tehdään suoraan kortin kokoiselle pinnalle vasta valinnan jälkeen.
- **Vaikeat tapaukset.** Paikallinen kuvahaku löysi 7/7 aiempaa kamerakuvaa. Tallennettu OCR-aineisto vahvisti 4/7. Selaimen erillisessä 456 varjokuvan kokeessa nykyinen kuvapolku valitsi 447 oikeaa ykkösehdokasta. Hyväksymisehdot täyttyivät 45 kertaa, aina oikealla painoksella. Vanha 0,68-rajan vertailu epäonnistuu edelleen yhdellä väärällä osumalla. Sen tulos säilytettiin näkyvissä. Erillisessä 72 kuvan ilmaisinkokeessa jäi kolme havaintoa saamatta.
- **Kokoelma ja vienti.** Muutokset voidaan kumota seuraavaan korttimuutokseen asti. Määrä ei putoa yli 99 kappaleen pinossa. Epävarma kuvatulos vaatii painoksen tarkistamisen ennen joukkovalintaa. Käyttäjä voi viedä joko hakutulokset tai kaikki rivit. CardNexus-muodon mahdollisesta tietohäviöstä varoitetaan.
- **Paketointi.** Molemmat mallit toimivat supistetulla ONNX-paketilla. Pakkaamaton `dist` pieneni 254,4 MiB:stä 192,7 MiB:iin. MSI-asentimen koolle ei ole uutta mittausta. Kehitystyökalut päivitettiin Vite 7:ään. npm:n riippuvuustarkistuksessa oli päivitysten jälkeen nolla löydöstä.
- **Rajaukset.** Ulkoasu ja laajemmat ominaisuudet, kuten CSV-tuonti ja vaihtolistat, jäivät myöhemmiksi. Uudesta versiosta ei asennettu MSI:tä. Julkaisupolkua ja puhdasta WebView2-profiilia ei testattu GitHub Actionsissa tai aidossa Windows-päivityksessä. Kuvapäivitys tunnistaa puuttuvat ja tyhjät paikalliset kuvat. Se ei tarkista kaikkien olemassa olevien tiedostojen sisältöä.

### Kameravideoiden uusintakoe ilman verkkokameraa

[Paikallinen toistotesti](scanner-experiments.md#local-camera-recording-replay) syötti kolme aiemmin kuvattua kameravideota normaalinopeudella Edgeen. Testi käytti erillistä profiilia, alkuperäistä settisuodatinta ja Q8-mallia. Loki ei ohjannut tunnistusta. Alla verrataan hyväksyttyjen painosten järjestystä. Vahvistusaika alkaa ensimmäisestä saman painoksen ehdokkaasta edellisen hyväksynnän jälkeen.

| Aineisto | Vanhan lokin hyväksynnät | Samassa järjestyksessä | Vahvistusajan mediaani ennen ja uusinta-ajossa |
| --- | ---: | ---: | --- |
| Nopeat vaihdot, 63,5 s | 24 | 24 | 171 ms → 183 ms |
| Aiemmin hitaat kortit, 68 s | 6 | 6 | 4,72 s → 0,23 s |

Nopea sarja ajettiin ennen jäljempänä kuvattua OCR-korjausta ja hidas sen jälkeen. Nopeassa sarjassa kaikki 24 painosta hyväksyttiin kahden sekunnin sisällä vanhan lokin ajankohdasta. Lisäksi alussa näkyvä kortti hyväksyttiin kerran. Alkuperäisessä skannauksessa sen uudelleenlisäys oli estetty jo tallennuksen alkaessa. Hitaassa sarjassa viisi kuudesta painoksesta hyväksyttiin yli kaksi sekuntia aiemmin. Sarjan pisin vahvistusaika oli vanhassa lokissa 25,46 sekuntia ja uusinta-ajossa 0,72 sekuntia. Eroja ei voi kohdistaa yksittäiseen koodimuutokseen.

Riimuja sisältävä 93 sekunnin video paljasti, että keskeytynyt tekstintunnistus saattoi lähettää kuvan jo suljetulle taustaprosessille. [Tekstinlukija](../src/lib/cardTextReader.js) valmistelee kuvan ennen lähetystä ja tarkistaa vielä, ovatko pyyntö ja taustaprosessi voimassa. Riimujen tunnistus kokeilee kutakin nimelle ja setille tarkoitettua rajausta vain kerran kummallakin esikäsittelyllä. Jos nimi jää lukematta, jäljellä oleva aika voidaan käyttää toiseen rajaukseen tai uuteen ruutuun.

**Riimujen tunnistus on yhä epävarmaa.** Vanhassa lokissa oli 18 hyväksyntää, joista seitsemän oli riimuja. Keskeytysvirheen korjauksen jälkeen kaksi ajoa toisti 13 ja 10 hyväksyntää. Päällekkäisten tekstilukujen poiston jälkeen kaksi ajoa toisti kumpikin 8 hyväksyntää. Niistä ensimmäisessä toistui yksi ja toisessa kolme riimuhyväksyntää. Tekstintunnistuksen aikaraja ylittyi 10 ja 9 kertaa. Virhe suljetun taustaprosessin käytöstä ei uusiutunut. Vähäisemmät lukukerrat näkyvät [yksikkötestissä](../tests/runes.test.mjs), mutta näillä videoajoilla ei saatu näyttöä laadun paranemisesta.

Puolinopeudella sovellus hyväksyi 15/18 aiemmista korteista. Tavallisten korttien osuus oli 11/11 ja riimujen 4/7. Käsittelyyn päätyi 219 havaintoa, kun normaalinopeudella niitä oli kahdessa viimeisessä ajossa 84 ja 85. Lisäajasta oli hyötyä tässä kokeessa. Hidastetun videon viiveet eivät ole vertailukelpoisia normaalinopeuden kanssa.

Hidastetussa ajossa tekstintunnistus alkoi 13 kertaa alusta syyllä `capture-gap`. [Nykyinen tarkistus](../src/lib/cardTextVerification.js) mittaa havaintojen välin kuvankäsittelyn jälkeen. Seuraavassa kokeessa kannattaa erotella kameraruutujen välinen aika ja niiden käsittelyyn kulunut aika, jotta turhat keskeytykset löytyvät.

Vanha loki kertoo, mitä sovellus hyväksyi. Oikeita painoksia ei ole merkitty videoille erikseen. Videon pakkaus, kuormitus ja käsittelyyn päätyvien ruutujen ajoitus vaikuttavat tuloksiin. Kokeesta ei voi päätellä yleistä tunnistustarkkuutta tai uuden kameran tarkennusviivettä.

### Jatkokoe riimuilla 12.12. illalla

Uusi mittaus erotti toisistaan ruutujen kuvausajat ja tunnistuksen valmistumisajat. Lähtöajossa jokaisen 13 pitkän tauon aikana kameran liikkeenseuranta oli havainnut muutoksen. Pelkkä käsittelyn hitaus ei siis selitä näitä katkoja. Kamerapuskuri katkaisee seurannan myös todellisen yli 1,5 sekunnin kuvaustauon jälkeen. Viivästynyt tulos voi jatkaa samaa tunnistusta vain, jos kuvat ovat tuoreita ja niiden välissä ei ole liikettä tai kameran vaihtoa.

| Saman 93 s videon ajot normaalinopeudella | Havaintoja | Lokin hyväksynnöistä toistui | Riimuista toistui | OCR-aikakatkaisuja | Riimujen kuvanvertailu keskimäärin |
| --- | ---: | ---: | ---: | ---: | ---: |
| Jatkokokeen lähtöajo | 79 | 4/18 | 2/7 | 7 | 694 ms |
| Kuvanvertailu ja tekstin esikäsittely optimoitu | 79 | 4/18 | 0/7 | 10 | 636 ms |
| Lisäksi vahvistus toisen tekstiluvun valmistuessa | 85 | 11/18 | 6/7 | 4 | 600 ms |
| Uusinta, jossa sama väriruudukko palvelee myös painosvertailua | 68 | 4/18 | 2/7 | 7 | 710 ms |

Taulukossa lasketaan samassa järjestyksessä toistuneet painokset. Jos vaaditaan lisäksi enintään kahden sekunnin aikaero lokiin, vastaavat määrät ovat 4, 4, 9 ja 3. Yksikään ajo ei tuottanut järjestysvertailun ulkopuolisia hyväksyntöjä. Ajojen välillä muutettiin koodia ja koneen kuormitus vaihteli. Nopeimman ajon tulos ei toistunut. Näillä ajoilla ei voi osoittaa, että tunnistus olisi yleisesti nopeutunut tai tarkentunut.

- [Kuvanvertailu](../src/workers/cardVisual.worker.js) voi käyttää saman ruudun aiempia ORB-piirteitä kerran. Pyyntö, ruutu ja vertailukuvan tunniste tarkistetaan. Muut kuvamaskit ja piilotetut painokset tutkitaan edelleen. [OpenCV-laskennan](../src/lib/cardVisualGeometry.js) erilliskokeessa saman synteettisen riimukuvan vertailun mediaani laski 31 millisekunnista 20 millisekuntiin ja uusinnassa 42 millisekunnista 27 millisekuntiin. Molemmissa kokeissa versioita ajettiin vuorotellen, kumpaakin 11 kertaa lämmittelyn jälkeen. Vertailujen tulokset olivat identtiset myös eri kuvia verrattaessa. Mittaus koskee vain yhtä työvaihetta.
- [Tekstinlukija](../src/lib/cardTextReader.js) kokeilee edellisessä onnistuneessa luvussa toiminutta esikäsittelyä ensin. Se lukee nimen ja setin aina uudesta kuvasta. Saman setin epäselvä painos siirtyy suoraan täydellisen korttinumeron lukuun. Ristiriitainen nimi, setti tai korttinumero estää vahvistuksen.
- [Tekstin vahvistus](../src/lib/cardTextVerification.js) voi valmistua kahden itsenäisen kuvan perusteella jo toisen ruudun käsittelyn aikana. Toista lukua odotetaan korkeintaan 350 ms alkuperäisen aikarajan puitteissa. Liikkeen seuranta jatkuu odottaessa. Kahdessa viimeisessä ajossa tällä tavalla valmistui kuusi ja kolme OCR-vahvistusta. Sama kortti voi saada useita vahvistuksia, mutta kaksoislukko ja tallennuksen tarkistukset ovat voimassa.

**Kuuden kortin vertailu uusimmalla koodilla.** Aiemmin hitaalla 68 sekunnin tallenteella toistui nyt 5/6 hyväksyntää. Kaikki viisi tapahtuivat yli kaksi sekuntia alkuperäistä hyväksyntää aiemmin. Näiden viiden painoksen ensimmäisestä ehdokkaasta hyväksyntään kului mediaanina 0,707 s, kun alkuperäinen loki antoi 4,734 s. Kuudes painos jäi hyväksymättä. Aiemman 6/6-ajon tulos 0,23 s ei siis toistunut. Testisarjan suoritus alkoi tämän videoajon loppupuolella, joten kuormitus saattoi vaikuttaa tulokseen.

Väliin jääneelle painokselle alkuperäisen lokin ensimmäisestä ehdokkaasta hyväksyntään kului 1,46 s. Muilla viidellä vastaava väli oli vähintään 4,05 s. Myös riimuvideon loppuosassa oli lyhyitä havaintojaksoja. Näistä ajoista ei voi päätellä tarkasti, kauanko kortti oli näkyvissä. Seuraavaan vertailuun kannattaa merkitä videoilta erikseen kortin tulo kuvaan, poistuminen ja oikea painos. Mittaa samaa jaksoa vuorotellen molemmilla versioilla, ilman muita testejä taustalla.

**Lopputarkistus.** `npm run check` läpäisi 286 sovellustestiä, kaksi aineistotestiä ja 12 Rust-testiä. Tuotantokoonti ja `cargo check` onnistuivat. Yllä olevan digitaalisten korttien kokeen tulokset ovat jatkokoetta edeltävältä versiolta. Tämän vaiheen selaintestit käyttivät paikallisia kameravideoita. Asennettua sovellusta ja käyttäjän kokoelmaa ei muutettu.

## Alkuperäinen katselmus

**Ensimmäinen korjaus on tallennuksen varmistaminen.** Nykyinen käyttöliittymä voi ilmoittaa onnistumisesta ja hukata erän. Seuraavaksi estä epävarman painoksen hyväksyminen sekä kamerassa että kuvan joukkovalinnassa. Nopeustyö kannattaa aloittaa OpenCV:n aikakatkaisusta. Sen vaikutus näkyi jo pienessä vertailussa ilman hyväksymiskriteerien höllentämistä.

## Julkaisun kannalta tärkeimmät löydökset

P0 tarkoittaa tässä tietojen menettämisen riskiä. P1 vaikuttaa kokoelman oikeellisuuteen tai tunnistuksen luotettavuuteen. Luokitus on katselmoijan ehdotus.

### P0 · Epäonnistunut tallennus voi hävittää koko erän

**Toistettu eristetyssä tallennustestissä.** Lähtötilana oli tyhjä kokoelma ja yksi viiden kappaleen rivi Pending-listalla. Testi esti vain kasvavan `riftbound_scanned_cards`-avaimen kirjoituksen virheellä `QuotaExceededError`. Käyttäjä valitsi **Add all**. Käyttöliittymä näytti onnistumisilmoituksen, vaikka uudelleen avattaessa molemmat listat olivat tyhjiä. Virhe injektoitiin testiin. WebView2:n todellista tilarajaa ei täytetty.

[App.jsx, rivit 67–83, 774–784 ja 978–993](../src/App.jsx#L774) kirjoittaa kolme avainta erikseen ja käsittelee virheen vain konsolissa. Myös lukuvirhe on vaarallinen. Viallinen JSON korvautui käynnistyksessä tyhjällä listalla, ja kelvollinen mutta vääränmuotoinen `{}` kaatui [restoreCardEntries-kutsuun](../src/lib/collection.js#L25).

- Tee kokoelman, jonon ja viimeisimpien skannausten siirrosta yksi IndexedDB-kirjoitustransaktio. Näytä onnistuminen vasta `oncomplete`-tapahtuman jälkeen. Epäonnistuessa säilytä erä, näytä pysyvä virhe ja tarjoa uusi yritys sekä varmuuskopio.
- Tarkista latauksessa rakenne, tunnisteet ja määrät ennen kirjoittamista. Erottele myös puuttuva, vioittunut ja tilapäisesti lukukelvoton tietue. Säilytä alkuperäinen arvo, kunnes migraatio on luettu takaisin ja tarkistettu.
- Käytä yhtä kirjoittajaa tai revision tarkistusta. [Sivun sulkeminen](../src/App.jsx#L812) kirjoittaa koko tilan uudelleen. Toinen auki oleva ikkuna voi palauttaa vanhan tilan. Tämä on koodiriski, jota ei kokeiltu kahdella samanaikaisella ikkunalla.

Keskeytä tallennus hyväksymistestissä eri vaiheissa ja avaa sovellus uudelleen. Viiden kopion pitää löytyä täsmälleen kerran joko jonosta tai kokoelmasta. Virheestä toipuminen ja saman operaation uusinta eivät saa lisätä tuplia.

### P1 · Settisuodatin voi tehdä väärästä painoksesta näennäisesti yksiselitteisen

[Hakualgoritmi](../src/lib/cardMatcher.js#L239) laskee eron toiseksi parhaaseen osumaan valitusta joukosta. [Kuvageometrian tarkistus](../src/lib/cardVisualVerifier.js#L90) huomioi myös piilotettuja painoksia. Jos tämä tarkistus ei ratkaise painosta, [tunnistuksen varareitti](../src/lib/cardRecognition.js#L166) ei aina vaadi tekstivahvistusta. [Hyväksyntä](../src/lib/scanAcceptance.js#L40) voi silloin perustua pelkkään suodatetun joukon eroon.

| Oikea kortti | Kaikki setit, ero | Rajaus | Ehdokas rajauksen jälkeen | Ero | Yhden havainnon päätös |
| --- | ---: | --- | --- | ---: | --- |
| Sprite UNL-T07 | 0,00095 | OGN | OGN-274/298 | 0,25765 | Kelvollinen, väärä painos |
| Gold UNL-T05 | 0,00129 | SFD | SFD-T03 | 0,32653 | Kelvollinen, väärä painos |

Testissä käytettiin tietokannan oikeita piirrevektoreita ja simuloitiin hyväksyttävä kuvanlaatu, ratkaisematon `printing-needs-text` ja lukukelvoton teksti. Kummankin kortin päätös kaikilla seteillä oli epävarma. Tämä on toistettu päätössäännön virhe. Koe ei mitannut fyysisen kortin virhelukituksen todennäköisyyttä eikä vienyt näitä havaintoja kamerajonoon.

Pidä sallittujen tulosten joukko erillään vertailtavista kilpailijoista. Muodosta vertailuryhmät tunnisteen, nimen ja lähes saman kuvan perusteella tietokannan vaihtuessa. Jos painos jää ratkaisematta tai varmistava työntekijä ei ole käytettävissä, vaadi erottava painokoodi tai käyttäjän valinta. Säilytä eri kuvitusten nopea geometrinen vahvistus. Testaa myös väärä settivalinta, puuttuva referenssi sekä kuva- ja kameratilat.

### P1 · Tekstitunnistuksen vahva vastahavainto voi jäädä huomiotta

[CardTextVerification.verdict](../src/lib/cardTextVerification.js#L164) tarkistaa, esiintyykö yhden onnistuneen tekstiluvun tunniste viiden ehdokkaan joukossa. Jos se on listan toinen kortti, tieto ei välttämättä estä ensimmäisen hyväksymistä kuvalla. Eristetyssä kokeessa kuvan ehdokkaat A ja B saivat arvot 0,99 ja 0,89. Yksi nimen ja koodin luku tuki B:tä arvoilla 99/99. Muut luvut epäonnistuivat. Viiden 500 ms välein annetun havainnon jälkeen [automaattiskannaus](../src/hooks/useAutoScan.js#L180) lisäsi A:n 2 000 ms kohdalla.

Jos koko nimi ja koodi osoittavat B:hen, estä A:n hyväksyminen niin kauan kuin havainto on tuore. Vaadi B:lle edelleen kaksi riippumatonta lukua. Nollaa esto kortin vaihtuessa. Testaa myös yhden OCR-virheen korjaantuminen seuraavissa kuvissa.

### P1 · Valokuvan joukkovalinta ohittaa tarkistuksen

[ScanTab.jsx, rivit 595–609 ja 645–685](../src/components/scan/ScanTab.jsx#L595) säilyttää ristiriitaiset ehdokkaat tarkistettavina, mutta **Select all** valitsee kaikki yli 0,55:n osumat. [Valittujen rivien keräys](../src/lib/scanEntries.js#L2) ei tarkista päätöstä. Eristetty komponenttitesti tuotti osumalla 0,97 tilan `matched=false`, syyn `text-conflict` ja sekä lisäykseen että vientiin yhden tarkistamattoman rivin.

Erota tilat **valmis**, **tarkistettava** ja **käyttäjän vahvistama**. Käytä samaa kelpoisuusehtoa valinnassa, lukumäärässä, lisäämisessä ja CSV-viennissä. Tarkistettava rivi siirtyy vasta painoksen nimenomaisen valinnan jälkeen. Testissä yksi valmis ja yksi ristiriitainen rivi saavat tuottaa ensin yhden, tarkistuksen jälkeen kaksi vietävää riviä.

### P1 · Kappalemäärät, poistaminen ja vienti

| Havainto | Vaikutus ja korjaus |
| --- | --- |
| [Yhdistäminen](../src/lib/collection.js#L45) sallii yli 99 kappaletta. [Kokoelman](../src/components/scanner/ScannerCardRow.jsx#L83) ja [korttipaneelin](../src/components/identify/CardDetailPanel.jsx#L600) painikkeet rajoittavat määrän 99:ään. | Toistettu 99 + 21 = 120, minkä jälkeen **+** muutti määräksi 99. Yhtenäistä määräsääntö. Testaa 98, 99, 100, 120 ja vienti. |
| [Jonon roskakori](../src/components/scan/ScanTab.jsx#L1079) kutsuu [koko erän tyhjennystä](../src/App.jsx#L1014) myös yhden rivin ollessa valittuna. | Käytä erillisiä toimintoja valituille ja koko erälle. Näytä vaikutus kappaleina, pyydä vahvistus koko jonolle ja tarjoa kumoaminen. |
| [CardNexus-vienti](../src/lib/csvExporter.js#L143) poistaa tähden ja asettaa kaikille promoille OGNX:n. | 1 408 oletusrivistä syntyi 1 363 erilaista CSV-riviä. 45 paria eli 90 painosta menetti erottelun, esimerkiksi OGN-299 ja OGN-299*. Piltover tuotti tässä kokeessa 1 408 eri riviä. Varoita häviöstä ja tarkista vastaanottajan formaatti ennen muutosta. |
| [Hakutulosten määrä](../src/components/collection/CollectionTab.jsx#L144) muuttuu, mutta [CSV](../src/App.jsx#L1062) vie koko kokoelman. | Näytä erikseen **Export all** ja **Export results** sekä kummankin rivi- ja kappalemäärät. Testaa nollan hakutuloksen tilanne. |

Vientitesti muodosti jokaisesta tunnisteesta yhden oletusrivin funktioilla `resolveCardData`, `createCardEntry` ja `generateCSV`. Kaikki läpäisivät sisäisen validoinnin. Vastaanottavien palveluiden tuontia ei kokeiltu.

## Nopeus ja skannausten laatu

### Mitattu pullonkaula

Sovellus sisältää jo [kahden tuoreen kuvan nopean reitin](../src/hooks/useAutoScan.js#L157). Hyväksytty kuvageometria voi ohittaa tekstiluvun ja [käyttää edellistä rajausta yhden kerran uudelleen](../src/hooks/useCardDetection.js#L120). Tämän reitin toimivuus kannattaa korjata ennen mallin vaihtamista.

[CardVisualVerifier](../src/lib/cardVisualVerifier.js#L18) lopettaa OpenCV-työntekijän aikarajan ylittyessä. Tavallisen vertailun raja on [500 ms](../src/lib/cardVisualVerifier.js#L51). Samalla menetetään [työntekijän välimuistissa](../src/workers/cardVisual.worker.js#L10) olevat piirteet. Seuraavat kuvat voivat osua uudelleenlataukseen ja joutua odottamaan [kahden sekunnin tekstivarmennusta](../src/lib/cardTextVerification.js#L6).

Kokeessa muutin ainoastaan tavallisen vertailun aikarajaa selaimeen ladattavassa testikopiossa. Hyväksymisrajat ja lähdekoodi säilyivät. Ensimmäisellä kierroksella järjestys oli 500 → 1 500 ms, toisella 1 500 → 500 ms.

| Mittari | Nykyinen 500 ms | Kokeilu 1 500 ms |
| --- | ---: | ---: |
| Kortin näyttämisestä ensimmäiseen oikeaan ehdokkaaseen, mediaani | 1,526 s | 1,747 s |
| Ensimmäisestä oikeasta ehdokkaasta hyväksyntään, mediaani | 2,467 s | 0,571 s |
| Näyttämisestä hyväksyntään, mediaani | 3,918 s | 2,359 s |
| Hitain kokonaisaika | 5,205 s | 2,948 s |
| Kuvageometrian perusteella hyväksytyt | 4/10 | 10/10 |
| Ensimmäinen oikea ehdokas osui kuvavarmennuksen aikakatkaisuun tai lataukseen | 9/10 | 0/10 |

Hyväksymisviiveen mediaani lyheni noin 77 % ja kokonaisajan noin 40 %. Ensimmäinen havainto hidastui. Vaiheiden mediaanit eivät summaudu kokonaisajan mediaaniksi. Pidempi aikaraja on lupaava koe, mutta pitkä odotus voi hidastaa epäselviä kortteja. Kymmenen suoritusta asetusta kohti ei riitä luotettavaan p95-arvioon tai uuden oletusarvon valintaan.

<details>
<summary>Koeasetelma ja tulokset korttia kohti</summary>

Tuotantoon koottu Vite-käyttöliittymä, erilliset taustalla toimivan Edgen selainkontekstit, 1 280 × 800 näkymä, verkkopyynnöt ulkoisiin HTTPS-lähteisiin estetty. Kameran tilalla oli 1 920 × 1 080 kuvapinta, josta sovellus sai 30 fps:n videovirran. Kortti piirrettiin kohtaan (660, 120) koossa 600 × 838 tasaiselle taustalle. Kaikki setit, kvantisoitu malli, normaali Auto-scan, perspektiivi ja tekstitunnistus käytössä. Korttien välissä oli tyhjä kuva vähintään 750 ms.

Alkuhetki oli ensimmäinen piirto, ehdokas ensimmäinen oikean ID:n `observation` ja loppu saman ID:n `accepted` sovelluksen [diagnostiikkakanavassa](../src/lib/scanDiagnostics.js). Loppu kertoo jonoon hyväksymisestä. Se ei sisällä levykirjoituksen valmistumista. Samat viisi selkeää tietokantakuvaa toistettiin molemmilla kierroksilla. Laitteisto, välimuistit, kuormitus ja testiselaimen ajastus vaikuttavat tuloksiin.

| Kortti | 500 ms, kokonaisajat (ms) | 1 500 ms, kokonaisajat (ms) | 500 ms, ehdokkaasta (ms) | 1 500 ms, ehdokkaasta (ms) |
| --- | ---: | ---: | ---: | ---: |
| RAD-099 | 5 090 / 5 205 | 2 618 / 1 617 | 2 866 / 3 066 | 545 / 521 |
| RAD-001 | 3 564 / 3 657 | 2 001 / 2 269 | 2 059 / 2 140 | 511 / 548 |
| RAD-065 | 2 646 / 3 226 | 2 878 / 2 948 | 2 175 / 2 455 | 834 / 861 |
| RAD-042 | 4 486 / 1 799 | 2 014 / 2 587 | 2 478 / 534 | 594 / 694 |
| RAD-034 | 4 178 / 4 491 | 1 363 / 2 449 | 2 633 / 2 956 | 279 / 677 |

</details>

### Seuraavat nopeuskokeet tärkeysjärjestyksessä

1. **Säilytä alustettu OpenCV-työntekijä.** Erota kehyksen odotusraja ja jumiutuneen työntekijän lopetusraja. Salli yksi käynnissä oleva työ ja uusin odottava kuva. Hylkää myöhästynyt tulos, jos kuva, seuranta, tietokanta tai suodatin vaihtui. Mittaa kylmä ja lämmin vertailu erikseen. Kokeile seuraavaksi viitekuvien piirteiden esilaskentaa versioidulla avaimella.
2. **Poista turhat rajaukset.** [YOLO](../src/lib/yoloDetector.js#L157) muodostaa jokaiselle vahvalle ehdokkaalle koko lähdekuvan lävistäjän kokoisen apupinnan ennen päällekkäisten laatikoiden karsintaa. Kymmenen päällekkäisen laatikon testissä tehtiin kymmenen rajausta ja säilytettiin yksi. 1 920 × 1 080 lähteellä yksi 2 203² RGBA-pinta vastaa noin 18,5 MiB:tä. Tämä on laskennallinen pintakoko. Huippumuistia ei mitattu. Rajaa vasta karsinnan ja kameran kohdevalinnan jälkeen, suoraan kortin kokoiselle pinnalle. Varmista, että 90 astetta kääntyneet kortit oikenevat.
3. **Vältä saman kuvan laskeminen uudelleen.** [Puskurin](../src/hooks/useCamera.js#L155) paras kuva voi olla jo käsitelty. [Toiston esto](../src/hooks/useAutoScan.js#L70) tapahtuu vasta tunnistuksen jälkeen. Valitse paras vielä käsittelemätön ruutu ennen YOLO:a. Säilytä erillisten vahvistuskuvien vaatimus. Mittaa myös tyhjän kuvan kahden tunnistusyrityksen kustannus ja ensimmäisen kortin viive.
4. **Nopeuta valokuvia ja käynnistystä.** [Kuvatuonnissa](../src/components/scan/ScanTab.jsx#L585) jokainen kortti rakentaa tekstihakemiston uudestaan ja OCR ajetaan peräkkäin. Jaa hakemisto kuvan kaikille korteille, näytä osumat sitä mukaa kuin ne valmistuvat ja vapauta [objekti-URL](../src/components/scan/ScanTab.jsx#L536) latauksen, virheen tai peruutuksen jälkeen. Käynnistä [malli ja korttitietokanta](../src/App.jsx#L432) rinnakkain kokeilussa ja poista kiinteä 400 ms odotus, jos virhetilat ja latausnäkymä toimivat.
5. **Profiloi vasta sitten vaihtoehtoinen laskenta.** Nykyinen [ONNX Runtime](../src/lib/yoloDetector.js#L11) käyttää yhtä WASM-säiettä. Vertaa taustasäiettä, erillistä natiivia ONNX-ajoa ja nykyistä versiota samoilla tallenteilla. Laske kuvan siirrot, kylmäkäynnistys, muistinkäyttö ja vanhojen koneiden tuki mukaan.

Erillisessä simuloidun kameran käyttöliittymäajossa selain ilmoitti kahdesti `Cannot read properties of null (reading 'postMessage')`. Viisi korttia päätyi silti jonoon. Tarkista erityisesti peruutus työntekijän alustuksen ja [OCR-kutsujen](../src/lib/cardTextReader.js#L206) välillä. Virheen alkulähde jäi vahvistamatta.

### Laadun mittaus

[Selainkoe](../tests/fixtures/card-validation.html#L55) **epäonnistui** varjotapauksessa. Se käyttää perusvertailua ja [oletusrajaa 0,68](../src/lib/scanQuality.js#L119), kun sovelluksen [itsenäisen kuvavertailun raja on 0,90](../src/lib/scanAcceptance.js#L5). Koe ei suorita koko kameran geometria-, teksti- ja peräkkäisten kuvien tarkistusta.

| Aineisto | Syötteitä | Oikea ykkönen | Hyväksyttyjä | Väärin hyväksyttyjä |
| --- | ---: | ---: | ---: | ---: |
| Puhtaat viitekuvat | 1 408 | 1 389 | 1 290 | 0 |
| Hämärä ja kohina | 456 | 446 | 423 | 0 |
| Lämmin sävy | 456 | 448 | 423 | 0 |
| Matala resoluutio | 456 | 448 | 424 | 0 |
| Erittäin tumma | 456 | 447 | 0 | 0 |
| Varjo | 456 | 378 | 263 | 1 |
| Heijastus | 456 | 395 | 280 | 0 |
| ONNX ja vertailu | 72 | 69 | 69 | 0 |

Varjostettu Iron Revenant (RAD-170) päätyi The Zero Driveksi (SFD-090) arvolla 0,797. Nykyinen pelkän kuvan 0,90-raja estäisi tämän arvon yksinään. Kolme puuttunutta ONNX-havaintoa olivat saman Chaos Rune -painoksen (RAD-R05a) kaikki kolme koetilannetta. Säilytä tapaukset regressioina ja aja ne myös varsinaisella hyväksymispolulla. Älä muuta vanhaa koetta vihreäksi pelkällä kynnyksen vaihdolla.

Paikallisessa kamerakuvien testissä haku löysi 7/7 oikeaa korttia, ja erillinen tallennettujen OCR-lukujen koe vahvisti 4/7. Kahdeksassa aiemmassa lokissa oli yhteensä 130 hyväksyntää. Geometriareitin 80 hyväksynnän mediaani ehdokkaasta hyväksyntään oli 182 ms, tekstin ja paikallisten kuvapiirteiden kautta saatujen 34 hyväksynnän mediaani 5 774 ms. Lokien koontiajat, kortit ja suodattimet vaihtelivat, ja kahdessa istunnossa ei ollut hyväksyntöjä. Lokiaineiston versiomerkintä oli 2026.05.12.1. Näistä ajoista ei voi päätellä nykyisen version nopeutta tai virheosuutta.

**Ehdotettu seuraava hyväksymiskoe** sisältää vähintään 100 erillistä esitystä eri kameroilla, valaistuksilla ja kulmilla sekä painosparit, riimut, tyhjät ruudut, nopeat vaihdot ja tarkoituksella väärät suodattimet. Kirjaa odotettu painos ja ensimmäinen luettava kuva etukäteen. Raportoi mediaani ja p95 molemmista vaiheista, virheet, hylkäykset, aikakatkaisut ja tuplat kaikista esityksistä. Ehdotettu tavoite selkeille korteille on enintään 0,3 s mediaani ehdokkaasta hyväksyntään ja enintään 1 s p95 koko tapahtumalle, ilman yhtään väärää automaattihyväksyntää testijoukossa. Tavoitetta ei vielä ole osoitettu.

## Käyttöliittymä ja työnkulku

Säilyttäisin tumman sinisen ja kullan, korttien esikatselun sekä hyväksyntä-äänen. Kameran ja tarkistuksen erottaminen on toimiva lähtökohta. Suurin käytettävyysongelma on epäselvyys siitä, onko kortti tunnistettu, jo jonossa vai pysyvästi tallessa.

| Tarkistettu kohta | Suositus |
| --- | --- |
| [Skannausnäkymässä](images/scanner-preview.png) sarjavalinta peittää kehyksen kulmaa. Onnistuneen lisäyksen jälkeen näkyvissä voi olla yhä **Confirming card**. Kolme viimeistä korttia vievät suuren osan jonosta kahteen kertaan. | Siirrä valinta kamera-alueen yläpuolelle avattavaksi suodattimeksi. Näytä yksi tila kerrallaan, esimerkiksi **Reading**, **Check printing**, **Added · next card**. Merkitse viimeisin rivi itse jonossa. Pidä painokoodi ja kuvan reunat vapaina. |
| [Korttipaneeli](../src/components/identify/CardDetailPanel.jsx#L241) näyttää vain prosenttimerkin, koska `activeMatch.sim` puuttuu. [Käsin lisätty kortti](../src/App.jsx#L895) saa arvon 1. | Näytä tavallisessa näkymässä varmennustapa tai **Manual**. Jos pistemäärä pidetään, lue oikea `similarity` ja nimeä se kuvien samankaltaisuudeksi. |
| [Korjaushaussa](../src/components/identify/CardDetailPanel.jsx#L91) haetaan vain nimeä. Aineistossa oli 151 samaa nimi–setti-yhdistelmää, joihin kuului yhteensä 461 painosta. | Hyödynnä [manuaalihaun](../src/components/scan/ScanTab.jsx#L193) hakukenttiä. Näytä pienoiskuva, koodi, tähti ja painostunniste myös ruudunlukijalle. Hae sekä tunnisteella että nimellä. |
| Tallennettu RAD-suodatin palautui käynnistyksessä tyhjäksi. [Alustava lista](../src/App.jsx#L162) sisältää vain All sets ja [siivous](../src/App.jsx#L802) suoritetaan liian aikaisin. | Odota onnistunutta tietokannan latausta. Säilytä valinta latausvirheessä. Tarkista myös kameravalinta ennen ja jälkeen käyttöluvan. |
| 980 × 700 ikkunassa [Manual add](../src/components/scan/ScanTab.jsx#L890) katosi kokonaan tyhjällä jonolla. Asetuksiin siirtyessä simuloitu videoraita pysyi aktiivisena. | Pidä käsin lisääminen näkyvissä myös tyhjässä kapeassa näkymässä. Pysäytä [kameraraita](../src/App.jsx#L335) poistuttaessa ja palauta vain käyttäjän aloittama istunto. Testaa myös keskeneräinen kameralupapyyntö. |
| [Navigaation](../src/components/BottomTabBar.jsx#L37) passiivinen teksti on 10 px. [Väriparin](../tailwind.config.js#L8) laskettu kontrasti on noin 1,63:1. [Onnistumisanimaatiossa](../src/components/scan/ScanAddAnimation.jsx#L22) viitataan mm. puuttuviin sävyihin `rift-950`, `rift-50` ja `gold-200`. | Kokeile 13–14 px tekstiä ja `rift-300`-sävyä (noin 6,85:1 samalla pohjalla). Korjaa puuttuvat värit. Lisää nimetty painike jokaiselle kuvaketoiminnolle, näppäimistötuki, näkyvä kohdistus ja Escape-sulku [vahvistusikkunaan](../src/components/scanner/ManualScanReview.jsx#L7). |

Siirtäisin **Settings**-näkymässä kameran, eräoletukset ja viennin alkuun. Yhdistäisin seuraavaan osaan kortti-, hinta- ja sovelluspäivitykset viimeisimmän onnistumisen ja virheestä palautumisen kanssa. Nostaisin **Storage & backup** -kohdan omaksi osiokseen. Mallivalinta ja tekniset yksityiskohdat sopivat lisäasetuksiin.

### Hinnat ja puuttuvat ominaisuudet

Ajoin [hintojen täsmäytyksen](../src/lib/priceSync.js#L246) [yhteisön julkisella tiedostolla](https://github.com/cristian-bravo/riftbound-prices/blob/main/cards.csv), jonka rivien päiväys oli 12.12.2026. Ajo käsitteli tiedot muistissa. Hintatiedoston 1 601 rivistä 377 jäi ilman kohdistusta. Ristiriitaisia tunnisteita oli 18. Lopputuloksena oli **1 188 hinnoiteltua painosta 1 408:sta (84,4 %)**. Lähteen rivit ja paikalliset painokset ovat eri laskentayksiköitä.

[Jonon arvo](../src/components/scan/ScanTab.jsx#L148) voi näyttää 0,00 €, vaikka kaikilta korteilta puuttuisi hinta. Näytä tällöin **No prices available**. Kun hintoja on osalle korteista, näytä esimerkiksi **12/15 copies priced** sekä lähdepäivä. Säilytä tiukka setin ja keräilynumeron vastaavuus. Hinta on lähteen tilannekuva, eikä se erottele kaikkia kunnon, kielen ja viimeistelyn yhdistelmiä.

Etenisin uusien ominaisuuksien kanssa seuraavassa järjestyksessä.

1. **Varmuuskopio ja palautus** sekä viimeisen erän kumoaminen suojaavat jo tehtyä työtä.
2. **Tarkistusjono ja pikanäppäimet** mahdollistavat pinon jatkamisen, vaikka jokin painos jäisi epäselväksi. Pikanäppäimillä voi valita ehdokkaan, muuttaa määrää ja perua viimeisen lisäyksen.
3. **CSV-tuonti esikatselulla** näyttää tuntemattomat koodit ja mahdolliset tuplat ennen kirjoittamista. Anna valita lisääminen tai yhdistäminen. Vältä automaattista korvausta.
4. **Settien täyttöaste, puuttuvat kortit ja vaihtolistat** hyödyntävät nykyisiä painostunnisteita. Erottele uniikit kortit, painokset, varianttirivit ja fyysiset kappaleet.

## Windows-asennus ja tallennus

| Osa | Nykyinen sijainti ja vastuu |
| --- | --- |
| Ohjelma | Windows x64 MSI. Paikallisen WiX-koonnin oletus on konekohtainen `C:\Program Files\Riftbound Scanner\RiftboundScanner.exe`. [Tauri-asetuksissa](../src-tauri/tauri.conf.json) on mukana WebView2-asennuksen käynnistysohjelma. |
| Käyttäjän tiedot | `%LOCALAPPDATA%\com.teme1999.riftboundscanner\EBWebView`. WebView2:n localStorage sisältää kokoelman, odottavat kortit, viimeisimmät tapahtumat ja asetuksia. IndexedDB sisältää tuotuja tunnistus- ja hintatietoja. |
| Korttikuvat | Asennuksen mukana tulevat kuvat ovat sovelluksessa. [Rust-päivitys](../src-tauri/src/main.rs#L255) tallentaa uusia kuvia kansioon `%LOCALAPPDATA%\Teme1999\RiftboundScanner\data\cards`. |
| Diagnostiikka | Kehitysversion kuvat ja tallenteet ovat erillisissä `debug-scans`, `native-frames` ja `debug-recordings`-kansioissa. Tavallinen julkaisu ei tallenna videota automaattisesti. |

**Pidä ohjelma ja käyttäjädata erillään.** Nykyinen kansiojako on käyttökelpoinen. Ensimmäiseksi siirtäisin korvaamattoman datan samaan transaktioon ja tarjoaisin versioidun JSON-varmuuskopion käyttäjän valitsemaan sijaintiin. Kopioon kuuluvat painostunnisteet, variantit, määrät, erät, jono ja siirrettävät asetukset. Jätä kuvat, hinnat, konekohtaiset polut, kameratunnisteet ja mallit ulkopuolelle. Tarkista palautus ensin tyhjään testiprofiiliin ja varmista määrät sekä variantit ennen vaihtoa. Jos tarvitaan usean ikkunan samanaikaista muokkausta tai sovelluksen omaa varmistusrutiinia, arvioi Rustin hallitsemaa SQLite-tiedostoa myöhemmin.

- **Koko.** Julkaistun MSI:n koko oli 170,5 MiB. Paikallisen käyttöliittymäkoonnin pakkaamaton `dist` oli 254,4 MiB, josta korttikuvia 123,9 MiB, ONNX Runtimea 74,1 MiB, OCR:ää 22,3 MiB ja malleja 13,2 MiB. Nämä ovat eri mittauksia. Niitä ei pidä laskea yhteen asennuksen kooksi.
- **Paketointi.** [Vite](../vite.config.js#L33) kopioi neljä ONNX-ajoympäristön tiedostoparia. Testattu WASM-polku pyysi vain tavallisen `ort-wasm-simd-threaded`-parin. Kolme muuta paria ovat yhteensä 61,7 MiB pakkaamattomana. Kokeile rajattua tiedostolistaa, testaa molemmat mallit ilman verkkoa WebView2:ssa ja vertaa kahta rakennettua MSI:tä ennen säästölupausta.
- **Profiili.** Yhden paikallisen profiilin otoksessa WebView2-tiedostoja oli noin 887 MiB. Tästä Cache ja Code Cache veivät noin 781 MiB ja IndexedDB noin 18 MiB. Tulos riippuu käyttöhistoriasta. Näytä eri tallennusluokat erikseen ja tarjoa välimuistin rajattu tyhjennys vain palautettaville tiedoille. **Koko EBWebView-kansiota ei tule tyhjentää välimuistina.**
- **Tietokantapäivitys.** [Tuonti](../src/App.jsx#L370) hyväksyy pelkän epätyhjän korttilistan. [Yhdistely](../src/App.jsx#L507) voi merkitä koko aineiston 16 × 16 -ruudukolle ja jättää vanhat 8 × 8 -vektorit [haun ulkopuolelle](../src/lib/cardMatcher.js#L240). Tarkista uniikit tunnisteet, ruudukko ja äärelliset arvot ennen talletusta. Ohita tyhjä päivitys, jätä uudelleen laskettavat kuvapiirteet tallentamatta ja tarjoa puuttuvien kuvien korjaus myös [jo tunnetuille tunnisteille](../src-tauri/src/main.rs#L407).
- **Isot kokoelmat.** [Erien yhdistäminen](../src/lib/collection.js#L45) ja [rivi-indeksien etsintä](../src/components/collection/CollectionTab.jsx#L194) kasvavat neliöllisesti. Yhdistäminen tyhjään kokoelmaan kesti 1 408 rivillä noin 306 ms ja indeksikokeessa noin 3 ms (Node 24.15, yksi lämmittely, seitsemän ajon mediaani). Yksittäisessä lisäyksessä uuden indeksin luonti oli hitaampaa. Käytä eräkohtaista Map-rakennetta ja pysyviä rivitunnisteita. Mittaa renderöinti erikseen ennen listan virtualisointia.

### Päivitysten luotettavuus ja testikattavuus

[Julkaisun päivityssyöte](https://github.com/Teme1999/Riftbound-Card-Scanner/releases/latest/download/latest.json) ilmoitti version 26.10.3001 ja Windows x64 -asentimen osoite vastasi HEAD-pyyntöön koodilla 200. [Päivitys](../src/lib/appUpdater.js#L57) lataa paketin, pysäyttää kameran ja [tallentaa viimeisimmän tilan](../src/App.jsx#L718) ennen asennusta. Tämä suojaa päivitystä, mutta [usean avaimen kirjoitus](../src/lib/userStorage.js#L3) voi silti jäädä osittaiseksi.

Kokeile puhtaassa Windows-profiilissa asennusta, päivitystä vanhemmasta versiosta, keskeytystä, offline-käynnistystä ja poistoa sekä uudelleenasennusta. Varmista kokoelman, asetusten ja välimuistien kohtalo jokaisessa vaiheessa. Tässä katselmuksessa ei asennettu MSI:tä, varmennettu paketin allekirjoitusta sen tavuista tai testattu poistamisen jälkeistä palautumista.

| Tarkistus | Tulos |
| --- | --- |
| `npm run check` | 221 frontend-testiä, 2 aineistotestiä ja 10 Rust-testiä läpi. Vite-koonti ja Cargo-tarkistus onnistuivat. |
| Pythonin korttiaineistotestit | 3/3 läpi |
| Paikalliset aiempien kamerakuvien testit | 7/7 testitapausta läpi. Yksityisiä testikuvia ei sisällytetty. |
| Erillinen selaimen kuvatesti | Hylätty yhden varjotapauksen vuoksi. Ei kuulu npm:n tarkistusketjuun. |
| `npm audit --omit=dev --audit-level=moderate` | Yksi kohtalaisen vakavuuden riippuvuuslöydös. `onnxruntime-web@1.26.0` tuo `protobufjs@7.6.5`-paketin. [Ensimmäinen tiedote](https://github.com/advisories/GHSA-vr58-973w-rrxh) ja [toinen tiedote](https://github.com/advisories/GHSA-85hq-9rm8-3w8q). Päivitä yhteensopivaan korjausversioon ja testaa molemmat mallit. Sovelluskohtaista altistumista ei arvioitu. |

[Julkaisuautomaatio](../.github/workflows/release.yml#L4) käynnistyy jokaisesta työnnöstä `main`-haaraan. Erota PR-tarkistus ja julkaisu toisistaan. Ohita pelkät dokumenttimuutokset julkaisussa tai käytä erillistä julkaisutunnistetta. Sisällytä myös [Cargo.lock](../src-tauri/Cargo.lock#L2816) versionvaihtoon. [Nykyinen vaihe](../.github/workflows/release.yml#L79) tallentaa Cargo.toml:n, mutta lukitustiedosto päivittyy vasta myöhemmin Cargo-ajossa. Lisää erillinen tuotantopolun selainkoe ennen pakkaamista.

## GitHub-löydettävyys

[GitHubin hakuohje](https://docs.github.com/en/search-github/searching-on-github/searching-for-repositories) kertoo, että oletushaku koskee nimeä, kuvausta ja aiheita. README:n sisältöä voi hakea erikseen `in:readme`-rajauksella. Julkisessa repositoriossa ei tarkistushetkellä ollut aiheita. Issues oli pois käytöstä ja Discussions käytössä.

**Ehdotettu About-kuvaus**

> Riftbound TCG card scanner and collection manager for Windows. Scan cards offline with a webcam or photos, review printings, track prices and export CSV.

**Ehdotetut [Topics-aiheet](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/classifying-your-repository-with-topics)**

`riftbound` · `riftbound-tcg` · `card-scanner` · `tcg` · `trading-cards` · `collection-manager` · `league-of-legends` · `windows` · `tauri` · `computer-vision` · `ocr` · `onnxruntime`

Pidä nykyinen repositorion nimi, johon päivityssyöte jo viittaa. Aseta [jakokuvaksi](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/customizing-your-repositorys-social-media-preview) 1 280 × 640 pikselin kuva, josta tunnistaa työkalun, Windows-tuen ja skannaustilanteen. Julkaisutekstiin kannattaa kirjoittaa käyttäjälle näkyvät muutokset, tiedostonimi ja mahdolliset yhteensopivuusrajat. Mittaa vaikutus vertaamalla kävijöitä, viittaavia sivustoja ja MSI-latauksia yhtä pitkillä jaksoilla ennen muutosta ja sen jälkeen.

[README](../README.md) ohjaa nyt asentimelle, ensimmäiseen skannaukseen ja käytössä olevaan tukikanavaan. [Käyttöohje](user-guide.md) ja [kehittäjäohje](../CONTRIBUTING.md) säilyttävät yksityiskohdat. Julkisia GitHub-asetuksia, jakokuvaa tai julkaisuja ei muutettu.

## Ehdotettu toteutusjärjestys

1. **Tietojen säilyminen.** Transaktio, varmuuskopio ja palautus, virhenäyttö, poistojen kumoaminen ja yhteinen määräsääntö. Keskeytys- ja migraatiotestit ennen julkaisua.
2. **Painoksen oikeellisuus.** Suodattimen ulkopuoliset kilpailijat, ristiriitainen tekstihavainto, valokuvien vahvistus ja häviöllisen viennin varoitukset. Tee yllä kuvatuista virhetapauksista automaattiset testit.
3. **Nopeus.** Ratkaise työntekijän uudelleenkäynnistys, vähennä rajauksia ja mittaa ensimmäisen havainnon viive. Hyväksy muutos vasta toistettavalla kamerakokeella.
4. **Käytettävyys ja jakelu.** Selkeä tarkistusjono, saavutettavat painikkeet, hintakattavuus, kapean näkymän toiminnot ja kameran sulkeminen. Mittaa paketin koko ja testaa päivitys ennen seuraavaa MSI-julkaisua.
