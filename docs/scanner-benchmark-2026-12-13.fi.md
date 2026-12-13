# Riftbound Scanner – tunnistuksen mittaukset 13.12.2026

Jatkomittaus [Ensimmäinen tunnistusehdokas ja riimujen hyväksyntä](candidate-and-rune-benchmark-2026-12-13.fi.md) alkaa kortin näkymisestä videolla ja käyttää tämän raportin versiota D lähtötasona.

**Nopean korttisarjan 22 yhteisellä hyväksynnällä mediaani ensimmäisestä saman painoksen ehdokkaasta hyväksyntään lyheni 194 millisekunnista 74–86 millisekuntiin.** Tämä mittari alkaa vasta, kun tunnistin on palauttanut ensimmäisen ehdokkaan. Heijastavat riimut voivat edelleen vaatia useita sekunteja.

Vertailukohta on [12.12. tehdyn katselmuksen](code-review-2026-12-12.fi.md) jälkeinen paikallinen työpuu ennen tämän päivän muutoksia. Kokeissa käytettiin 1 408 kortin paikallista tietokantaa, Q8-mallia, RAD-suodatinta ja erillisiä Edge-istuntoja. Tallenteet toistettiin normaalinopeudella. Asennettua sovellusta ja käyttäjän kokoelmaa ei muutettu.

## Tunnistusketjun muutokset

- [Piirteiden vertailu](../src/lib/orbMatching.js) laskee jokaisen 32-tavuisen ORB-kuvaajan kaksi lähintä naapuria tarkasti. [WebAssembly-toteutus](../src/lib/orbHamming.wat) käyttää yhtä 64 KiB:n muistialuetta. OpenCV toimii varalla. Etäisyyden raja, suhteellinen ero sekä geometrian ja tekstin vaatimukset säilyivät.
- [Paikannin](../src/lib/yoloDetector.js) lukee 806 × 1 080 pikselin kamerarajauksen ensimmäisessä mittakaavassa piirtoalustalta 891 072 tavua entisen 1 638 400 tavun sijaan. Tasavärinen reunus täytetään suoraan. Muutos koskee muistista luettua määrää. Paikannuksen kokonaisajan ei havaittu lyhenevän johdonmukaisesti.
- [Kamerapuskuri](../src/lib/scanQuality.js) ilmoittaa kuvan vaihtumisesta myös jo puskurista poistuneen kuvan tekstinlukijalle. [Automaattinen hyväksyntä](../src/hooks/useAutoScan.js) tarkistaa kahden kuvan ottovälin ja hylkää vanhentuneet tai väärässä aikajärjestyksessä saapuvat geometriatulokset.
- [Riimun seuraava ruutu](../src/hooks/useCardDetection.js) voi käyttää kerran vahvan paikannuksen koordinaatteja, kun kuva pysyy vakaana ja tekstinluku on kesken. Uuden kuvan kuvitus ja kilpailevat painokset tutkitaan uudelleen. Epäonnistunut tarkistus palauttaa tunnistuksen paikantimelle.

## Normaalinopeudella toistetut kameratallenteet

A on lähtöversio. B sisältää piirrevertailun, paikantimen ja keskeneräisten töiden käsittelyn muutokset. C käyttää riimun koordinaatteja tarvittaessa seuraavassa ruudussa. D vaihtaa lisäksi uusintayrityksen mittakaavaa peräkkäisten paikannusvirheiden jälkeen. Versiot tallennettiin erillisinä koonteina. Taulukon järjestys vastaa ajojen järjestystä. Samalla koneella ei ajettu muita vertailuja yhtä aikaa.

93,25 sekunnin tallenteen alkuperäisessä lokissa oli seitsemän riimun ja 11 muun kortin hyväksyntää. Järjestysvertailu sallii hyväksynnän aikaistumisen ja myöhästymisen. Tiukempi vertailu vaatii lisäksi enintään kahden sekunnin eron alkuperäiseen hyväksyntään videon kellolla.

| Ajo | Havaintoja | Sama järjestys | Riimut | Muut | Enintään ±2 s | OCR-aikakatkaisuja | Samojen 6 kortin mediaani |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| A1 | 84 | 11/18 | 5/7 | 6/11 | 9 | 6 | 382 ms |
| B1 | 174 | 17/18 | 6/7 | 11/11 | 15 | 7 | 114 ms |
| B2 | 199 | 16/18 | 5/7 | 11/11 | 14 | 8 | 125 ms |
| A2 | 120 | 18/18 | 7/7 | 11/11 | 16 | 9 | 348 ms |
| C1 | 199 | 18/18 | 7/7 | 11/11 | 17 | 6 | 100 ms |
| C2 | 205 | 17/18 | 7/7 | 10/11 | 15 | 5 | 158 ms |
| D1 | 221 | 18/18 | 7/7 | 11/11 | 16 | 5 | 102 ms |

Viimeinen sarake sisältää vain kuusi kerran esiintynyttä painosta, jotka osuivat aikaikkunaan kaikissa seitsemässä ajossa. Viive alkaa edellisen hyväksynnän jälkeen ensimmäisestä saman painoksen ehdokkaasta ja päättyy hyväksyntään. Näin puuttuvat ja toistuvat painokset eivät muuta vertailuryhmää. Otos suosii helppoja tapauksia. C2-ajossa RAD-063/167 jäi väliin. D1-ajossa kaikki hyväksyttiin, mutta ensimmäisen RAD-R01:n viive ehdokkaasta hyväksyntään oli 6,16 s ja RAD-R03:n 4,62 s. Yksin lähtöversion vaihtelu 11 ja 18 hyväksynnän välillä estää päättelemästä, että osumatarkkuus olisi yleisesti parantunut.

**Nopean sarjan ensimmäiset 63,5 sekuntia** toistettiin neljä kertaa. Alla olevan taulukon kaksi viimeistä saraketta on laskettu samoista 22 esityskerrasta, jotka täsmäsivät lokiin kaikissa ajoissa kahden sekunnin aikaikkunassa. Viiveet perustuvat millisekunneiksi pyöristettyihin korttikohtaisiin mittauksiin. P95 on lähimmän järjestysluvun menetelmällä valittu 21. havainto 22:sta.

| Ajo | Havaintoja | Lokista toistui | Mediaani kaikilla toistuneilla | Samojen 22 mediaani | Samojen 22 p95 |
| --- | ---: | ---: | ---: | ---: | ---: |
| C | 252 | 24/24 | 76,3 ms | 70,5 ms | 134 ms |
| A | 154 | 24/24 | 194,8 ms | 193,5 ms | 283 ms |
| D1 | 219 | 22/24 | 85,9 ms | 86 ms | 140 ms |
| D2 | 231 | 24/24 | 78,1 ms | 74 ms | 137 ms |

D1-ajossa RAD-099/167 ja RAD-070/167 jäivät väliin. RAD-070/167:stä saatiin kaksi vahvaa kuvaa, joiden välissä oli yksi vahvistamaton kuva. Tämän vuoksi peräkkäisten havaintojen vaatimus ei täyttynyt. Kaikki ajot lisäsivät myös tallenteen alussa näkyvän RAD-123/167:n. Alkuperäisen istunnon loki osoitti sen olleen jo lukittu. Toistotesti alkaa ilman aiempaa korttilukkoa.

## Käsin tarkistetut erikoispainokset

Noin 39 sekunnin videon alkuperäisessä lokissa ei ollut hyväksyntöjä. Tarkistin videosta nimet, sarjan ja painoskoodit ja merkitsin näkyvyysjaksot ennen vertailuajoja. Käytin alkuna ensimmäistä tutkittua kuvaa, jossa kortin etupuoli näkyi kokonaan, ja loppuna sen poistumista. Aikarajojen näytteenottoväli oli noin 125–150 ms. Sormet ja heijastukset peittivät paikoin osan painatuksesta.

| Ajo | Order Rune RAD-R06a | Body Rune RAD-R04a |
| --- | ---: | ---: |
| C1 | 4,66 s | jäi väliin |
| A | 7,36 s | jäi väliin |
| C2 | 8,08 s | 11,10 s |
| D1 | 5,70 s | 8,87 s |
| D2 | 6,59 s | 7,17 s |
| D3 | 7,10 s | 2,83 s |

Ajat alkavat kortin näkymisestä videolla ja päättyvät oikean painoksen ensimmäiseen hyväksyntään. Vääriä tai ylimääräisiä hyväksyntöjä ei näissä ajoissa havaittu. Otos on kaksi painosta samalta videolta. Ensimmäisen C-ajon jälkeen yksi erillinen diagnostiikka-ajo epäonnistui tulostusvaiheessa ja uusittiin. Sen tuloksia ei ole taulukossa.

D on viimeisin versio. Se muuttaa toisen paikannusyrityksen mittakaavaa, jos koko edellinen yritys jäi vaille ehdokasta ja sama kameranäkymä jatkuu. Ensimmäinen yritys säilyy aina mittakaavassa 0,85. Uusinta kiertää mittakaavoissa 1, 0,70 ja 0,925. Yhdelle ruudulle tehdään enintään kaksi paikannusajoa. Ensisijaisen tunnistuksen raja on edelleen 0,75. Heikompi ehdotus vaatii riippumattoman kuva- tai tekstivahvistuksen.

Mittakaavakokeessa aiemmat kaksi mittakaavaa tuottivat paikannusehdokkaan 19 ruudulle 27:stä. Kun kaikki neljä mittakaavaa kokeiltiin samoilla ruuduilla erikseen, ehdokas löytyi kuudelle muullekin ruudulle. Nämä ovat paikannusehdotuksia. Sovellus ei aja kaikkia neljää mittakaavaa samalle ruudulle. Niiden valintaan käytetty video on kehitysaineistoa. Siitä ei voi päätellä vaikutusta uusilla korteilla. Myös kuvituksen varmistus vaihteli ruudusta toiseen, vaikka ehdokas oli sama. Esimerkiksi 11 valitusta Body Rune -kuvasta oikea painos oli kärjessä jokaisessa, mutta vain neljässä kuvitus yksin riitti yhden ruudun vahvistukseen. Automaattinen lisäys tarvitsee kaksi erillistä havaintoa.

## Samat 18 pysäytyskuvaa

Yhden kuvan testissä videon purku tehtiin ennen ajanottoa. Mittaus kattaa paikannuksen ja kuvituksen tarkistuksen. Tekstintunnistus, usean kuvan hyväksyntä ja tallennus jäävät sen ulkopuolelle. Kaksi versiota käsittelivät samat 18 eri kamerarajausta ensin järjestyksessä A–B ja sitten B–A. Kaikkien kuvien pikselitiivisteet, valitut kortit ja vertailutulosten tiivisteet täsmäsivät. Jälkimmäisessä parissa tarkistettiin myös asetusten tiiviste molemmista lokeista. Ensimmäisen lähtöajon lokissa asetukset kirjattiin ilman tiivistettä.

| Mittari, mediaani | A1 | B1 | A2 | B2 |
| --- | ---: | ---: | ---: | ---: |
| Paikannus | 192,5 ms | 209,2 ms | 207,9 ms | 243,4 ms |
| Kuvituksen vertailu taustaprosessissa | 547,5 ms | 330,7 ms | 548,1 ms | 460,1 ms |
| Koko yhden kuvan testi | 788,9 ms | 551,1 ms | 765,3 ms | 750,3 ms |

Saman ruudun aikojen erotusten mediaani oli ensimmäisessä vertailussa −170,8 ms ja toisessa −66,9 ms. Tämä on eri laskutapa kuin taulukon kahden mediaanin vähentäminen toisistaan. Molemmissa vertailuissa kuvituksen käsittely nopeutui, mutta koko ruudun käsittelyajassa kuormituksen vaikutus oli suuri.

## Digitaaliset vertailukortit ja tallennus

[Selainkokeessa](../scripts/test-playback.mjs) sama viiden painoksen sarja syötettiin Q8-mallille kahdesti ja perusmallille kerran. Kaikki 15 esitystä hyväksyttiin ja tallentuivat oikeassa järjestyksessä. Alla ovat mediaanit ja hitain yksittäinen hyväksyntä. Kokeen alussa koneella käännettiin myös työpöytäversiota. Tämän kokeen ajoituksia ei käytetty mallien keskinäiseen paremmuusvertailuun.

| Malli | Ehdokkaasta hyväksyntään | Näyttämisestä hyväksyntään | Näyttämisestä tallennukseen | Hitain näyttämisestä hyväksyntään |
| --- | ---: | ---: | ---: | ---: |
| Q8, 10 esitystä | 124,5 ms | 1 148 ms | 1 150,5 ms | 1 668 ms |
| Perusmalli, 5 esitystä | 116 ms | 1 520 ms | 1 521 ms | 2 661 ms |

Näillä korteilla seuraava nopeutus kannattaa kohdistaa kortin näyttämisen ja ensimmäisen ehdokkaan väliseen aikaan. Tallennus valmistui pian hyväksynnän jälkeen. Koe tarkisti myös vanhojen tietojen siirron, siirron odottavista kokoelmaan, JSON-varmuuskopion palautuksen, uudelleenlatauksen ja kameravirran sulkemisen eristetyssä profiilissa.

## Toistaminen

- `npm run check` läpäisi 306 sovellustestiä, kaksi aineistotestiä ja 12 Rust-testiä. Tuotantokäännös ja Rust-tarkistus onnistuivat.
- Lisäsin vielä selaintestien käynnistystiedostojen syntaksitarkistuksen, kun erillinen tarkistus löysi tulostuskoodista kahdesti määritellyn muuttujan. Korjauksen jälkeen `npm test` läpäisi kaikki 307 testiä. Ajo D3 tarkisti myös merkintätiedoston ja raportoinnin alusta loppuun.
- Erikseen läpäistiin seitsemän paikallista kamerakuvien testiä ja kolme Python-testiä. `npm run test:playback` tuotti edellisen taulukon tulokset.

[Ohjeet tallenteen toistoon ja jaksojen merkitsemiseen](scanner-experiments.md#local-camera-recording-replay) sekä [pysäytyskuvien vertailuun](scanner-experiments.md#fixed-frame-comparison) kuvaavat paikalliset komennot. Videot, yksittäisten ajojen lokit ja merkintätiedostot jäävät julkisen aineiston ulkopuolelle.

Koe ei kata uuden kameran tarkennusta, valotusta, laiteviivettä tai asennetun Windows-sovelluksen todellista käyttötilannetta. Seuraavassa laajemmassa kokeessa tarvitaan erikseen merkittyjä painoksia, nopeita vaihtoja, tyhjiä jaksoja ja samankuvaisia eri sarjojen kortteja. Riimujen hyväksyntäviive on edelleen selvin ongelma.
