# Riftbound Scannerin julkaisukatselmus 13.12.2026

**Julkaisuehdokas 2026.12.13.1** · Windows x64 · Tauri ja MSI `26.12.1301`

Vertailukohta on julkaisu `v2026.10.30.1`. Sen Git-puu vastasi tarkistushetkellä myös `origin/main`- ja `origin/develop`-haarojen sisältöä. Katselmus koskee paikallisen työpuun muutoksia tähän lähtötilanteeseen nähden. Käyttöliittymän ulkoasu säilyy.

## Julkaisupäätös

**Valmis asennustestiin. Suosittelen tarkistamaan päivityksen vanhan version päälle ennen jakelua.** Muutos siirtää kokoelman ja skannausjonon uuteen tietokantaan. Vanhalla versiolla avattu kokoelma voi näyttää siirtoa edeltävän tilanteen. Suurin tunnistuksen rajoite on tavallisten riimujen lukittuminen lyhyissä näyttöjaksoissa.

## Korjatut löydökset tärkeysjärjestyksessä

| Taso | Havainto | Muutos ja todennus |
| --- | --- | --- |
| P1 | Hidas levykirjoitus saattoi yhdistää uuden skannauksen näkyvään riviin juuri ennen tyhjennystä tai määrän muutosta. Pelkkä rivitunniste ei kertonut, mitä käyttäjä oli nähnyt. | [Rivin tarkistus ja siirto](../src/App.jsx#L1019) säilyttää muuttuneet rivit ja niihin liittyvän historian. [Tietokantatestit](../tests/library.test.mjs) kattavat myös nopeita peräkkäisiä muokkauksia, perumisen ja osittain muuttuneen valinnan. |
| P1 | Päivityksen tiedostonimi, avaintunniste ja erillinen allekirjoitustiedosto eivät yksin todistaneet MSI-tiedoston sisältöä. | [Julkaisupaketti](../.github/scripts/prepare-update-release.mjs) vaatii oikean Windows x64 -version ja tyhjän kohdekansion. [Allekirjoituksen tarkistus](../scripts/validate-update-feed.mjs) varmistaa tavut ja allekirjoitetun kommentin ennen päivityssyötteen luontia. [Testeissä](../tests/release.test.mjs) myös muutettu sisältö ja väärä avain hylätään. |
| P2 | Viivästynyt kamera- tai tekstintunnistustulos saattoi päätyä jonoon tilan vaihduttua. | [Automaattitunnistus](../src/hooks/useAutoScan.js#L99) hylkää yli 1 500 ms vanhan tai epäkelvon kuvausajan. [SNAP](../src/App.jsx#L963) tarkistaa, että pyyntö on yhä voimassa jokaisen odotuksen jälkeen. [Testit](../tests/text-verification.test.mjs) kattavat välilehden vaihdon ja kesken jääneen uudelleenyrityksen. |
| P2 | Keskeytetty kuvatiedoston käsittely saattoi jatkua paikantimen palautuessa. Vanhan suodattimen osatulokset saattoivat jäädä valituiksi. | [Kuvatiedoston käsittely](../src/components/scan/ScanTab.jsx#L576) tarkistaa peruutuksen ja välittää paikantimen pysyvän virheen. Valmiit muokkaukset säilyvät. Uusi sarjavalinta tehdään kuvan tarkistuksen jälkeen **New**-painikkeella. |
| P2 | Paketin mukana vaihtunut kuva saattoi käyttää vanhassa paikallisessa tietokannassa alkuperäisen kuvan tunnistuspiirteitä. | [Käynnistyksen yhdistäminen](../src/lib/cardMatcher.js#L141) päivittää muuttuneeseen galleriaosoitteeseen liittyvät piirteet. Paikalliset tiedostopolut ja käyttäjän tuomat metatiedot säilyvät. [Testi](../tests/database.test.mjs) tarkistaa, ettei samaa päivitystä tallenneta joka käynnistyksellä. |
| P2 | Katkennut kirjoitus saattoi jättää välimuistiin osittaisen WebP-kuvan. Tunnisteiden kelpoisuustarkistukset erosivat päivitystapojen välillä. | [Windows-sovellus](../src-tauri/src/main.rs#L570) korvaa kuvan vasta onnistuneen kirjoituksen jälkeen. [Gallerian haku](../model/cards_scraper.py) tarkistaa tiedostonimet ja kirjainkoosta riippumattomat päällekkäisyydet. Virhetilanne testattiin aiemman kuvan säilymisellä. |

## Tallenteet ja jäljelle jäävä tunnistusriski

Kolme aiempaa tallennetta toistettiin normaalinopeudella Edgessä. Q8-malli, RAD-suodatin, 1 408 kortin päivitetty tietokanta ja merkityt jaksot olivat samat. Ensimmäisen ajon aikana koneella tehtiin myös käännöstyötä. Toinen ajo tehtiin ilman samanaikaista käännöstä lopullisella lähdekoodilla. Ajojen välissä korjattiin paikallisen tietokannan yhdistäminen ja kuvatiedoston suodattimen käsittely. Molemmissa toistoissa käytettiin puhdasta selainprofiilia.

| Ajo ja ryhmä | Oikea ensiehdotus | Hyväksytty jakson aikana | Ensiehdotus | Ehdokkaasta lukitukseen | Lukitus alusta |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1 · nopea sarja | 10/10 | 10/10 | 497 ms | 101 ms | 603 ms |
| 1 · tavalliset riimut | 7/7 | 6/7 | 1 317 ms | 1 792 ms | 3 006 ms |
| 1 · heijastavat erikoisriimut | 2/2 | 2/2 | 1 209 ms | 5 648 ms | 6 856 ms |
| 2 · nopea sarja | 10/10 | 10/10 | 394 ms | 53 ms | 462 ms |
| 2 · tavalliset riimut | 7/7 | 5/7 | 1 036 ms | 3 411 ms | 4 546 ms |
| 2 · heijastavat erikoisriimut | 2/2 | 2/2 | 1 333 ms | 3 421 ms | 4 755 ms |

Aika alkaa koko kortin näkyviin tulosta ja perustuu videon kelloon. Viiveet ovat mediaaneja. Lukitusviiveet sisältävät vain hyväksytyt jaksot. Kyseessä on 19 samaa jaksoa kahdesti. [Aiempi mittaus ja menetelmä](foil-and-first-suggestion-2026-12-13.fi.md) kuvaa merkintöjen tarkkuutta. Näistä ajoista ei voi arvioida luotettavasti kaikkien laitteiden tunnistustarkkuutta.

- Merkittyjen jaksojen ensiehdotuksista 38/38 oli oikein. Lukitus onnistui 35/38 kertaa. Vääriä tai kaksinkertaisia hyväksyntöjä ei ollut merkittyjen jaksojen sisällä. Toisella ajolla näkyvissä ollut RAD-123/167 hyväksyttiin ennen ensimmäistä merkittyä vaihtoa.
- Ensimmäisellä ajolla RAD-R06 jäi odottamaan tekstivahvistusta. Toisella RAD-R05 ei saanut hyväksyntää näyttöajan kuluessa. Sitä seuranneen RAD-R01:n kuva ja teksti tunnistettiin. Edellinen hyväksytty kortti oli kuitenkin sama RAD-R01, joten havainto sopii kaksoiskappaleiden estoon. Syytä ei voi osoittaa täysin varmasti ilman ruutukohtaista päätöslokia.
- Heijastavan RAD-R04a:n lukitus vaihteli 2,82 ja 11,51 sekunnin välillä. RAD-R06a:n vastaavat ajat olivat 6,69 ja 2,20 sekuntia. Seuraava kehityskohde on lyhyen kortinvaihdon erottaminen saman kortin toistosta. Pelkkä alustava ehdotus ei riitä avaamaan kaksoiskappaleiden estoa.

## Julkaisun tarkistukset

- Puhdas lähdekopio, lukitut npm-riippuvuudet ja tuotantokäännös ilman generoituja kortteja. Lopullisella lähdekoodilla ja päivitetyllä aineistolla `npm run check` läpäisi 350 JavaScript-testiä, kaksi aineistotestiä ja 13 Rust-testiä sekä Vite-käännöksen ja Cargo-tarkistuksen. Paikallinen Node oli 24.15.0. GitHub-työnkulku käyttää Node 22:ta.
- Molemmat mallit läpäisivät Edge-toiston, jossa ulkoiset verkkopyynnöt estettiin. Testi kattoi vanhan kokoelman siirron, skannausjonon, tallennuksen, JSON-palautuksen, uudelleenlatauksen ja kameran sulkemisen.
- Seitsemän paikallista kuvatestiä ja viisi Python-testiä läpäistiin. Gallerian 95 muuttunutta osoitetta ladattiin erilliseen kopioon. Kaikkien 1 408 kortin tiedot saatiin muodostettua. 80 kuvassa ja vastaavissa tunnistuspiirteissä oli eroja. Kaikki 1 408 WebP-kuvaa avattiin ja purettiin.
- `npm audit --audit-level=moderate` ei raportoinut löydöksiä. GitHubin työnkulut jäsennettiin paikallisesti ja julkaisun PowerShell-lohkojen syntaksi tarkistettiin. GitHub Actionsia ei käynnistetty.
- Julkaisunumeron, sovelluksen, WiX-asentimen sekä npm- ja Cargo-lukitusten yhtenäisyys tarkistetaan [versiotesteissä](../tests/release-version.test.mjs).

## Paikallinen asennuspaketti

Paketti `RiftboundScanner_2026.12.13.1_x64_en-US.msi` on 163 753 984 tavua. Tauri-päivitysallekirjoitus ja päivityssyöte tarkistettiin sovellukseen määritetyllä julkisella avaimella. Windowsin Authenticode-allekirjoitus puuttuu. Windows voi ilmoittaa tuntemattomasta julkaisijasta.

Aiemman paikallisen MSI:n `26.10.3001` ja ehdokkaan `26.12.1301` päivitystunniste on sama. Tuotetunnisteet eroavat, versionumero kasvaa ja MSI:n päivitystaulukko sisältää edellisen version. Tarkistus tehtiin lukemalla asennustietokannat. Asennusta ei suoritettu.

Paikallisen MSI:n SHA-256 on `AF377141D6BF7FDC64867E46B7AC119351CFBBCD9A15555F8C4D1358ED712BEA`. GitHubin mahdollinen uusi koonti saa oman tarkistussumman. Syöte viittaa tulevaan julkaisun osoitteeseen.

## Ennen jakelua

1. Asenna aiempi julkaisu erilliseen Windows-testiprofiiliin. Tee erillisiä normaali- ja foil-rivejä, lisää kortteja jonoon ja kirjaa kopiomäärät. Sulje sovellus ja ota kopio testiprofiilista.
2. Asenna ehdokas vanhan päälle. Tarkista käynnistys, kokoelman ja jonon määrät sekä asetukset. Avaa sovellus uudelleen verkkoyhteys katkaistuna. Vie ja palauta JSON-varmuuskopio. Kokeile päivitystä myös sovelluksen oman päivitystoiminnon kautta, kun testisyöte on saatavilla.
3. Tarkista kameralla nopea sarja, sama kortti kahdesti, lyhyesti näkyvä välikortti ja heijastavat riimut. Fyysistä kameraa tai asennetun sovelluksen päivitystä ei testattu tässä katselmuksessa.
4. Vie mukaan myös uudet lähdekoodi-, testi- ja työnkulkutiedostot. Tarkista `develop`-haaran muutokset ja hyväksy julkaisu erikseen. Siirto `main`-haaraan käynnistää [julkaisutyönkulun](../.github/workflows/release.yml), joka kokoaa paketin uudestaan. Varmista lopullisen syötteen URL, versio ja allekirjoitus. [Julkaisuteksti](release-2026.12.13.1.md) sisältyy työnkulkuun.

Jos ongelma havaitaan siirron jälkeen, säilytä WebView2-profiili ja ota JSON-varmuuskopio mahdollisuuksien mukaan. Vanhan ohjelmaversion asentaminen ei siirrä uudessa tietokannassa tehtyjä muutoksia takaisin vanhaan tallennusmuotoon. Julkaise korjaus suuremmalla versionumerolla.
