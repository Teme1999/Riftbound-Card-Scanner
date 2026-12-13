# Ensimmäinen tunnistusehdokas ja riimujen hyväksyntä 13.12.2026

Seuraavan kierroksen [erikoisriimujen ja ensiehdotusten vertailu](foil-and-first-suggestion-2026-12-13.fi.md) käyttää samoja merkittyjä jaksoja ja mittaa erikseen myös ehdotuksen lähdekuvan ajankohdan.

**Tavallisten riimujen ensimmäinen oikea painos löytyi mediaaniltaan 0,91 sekunnissa.** Lähtöversiossa aikaa kului 1,22 sekuntia. Molemmat erikoispainokset löytyivät kummallakin uusinta-ajolla, mutta hyväksyntään kului edelleen 3,03–7,48 sekuntia.

## Mitä vertailtiin

Lähtökohtana oli [aiemman mittauksen](scanner-benchmark-2026-12-13.fi.md) viimeinen paikallinen versio D. Otin siitä lähdekopion ennen tämän kierroksen muutoksia. Kummallekin versiolle tehtiin oma tuotantokoonnin kaltainen testikoonti. Kolme videota toistettiin normaalinopeudella erillisissä Edge-istunnoissa Q8-paikantimella ja RAD-suodattimella. Tietokannassa oli 1 408 korttia. Ajojen järjestystä vaihdettiin. Tunnistin ei saanut käyttöönsä merkintöjä eikä alkuperäisen lokin tunnistuksia.

Käsin merkityt jaksot alkoivat, kun kortin etupuoli näkyi kokonaan, ja päättyivät sen poistuessa. Nopean sarjan ensimmäisistä 30 sekunnista mukana oli kymmenen vaihtoa. Sekavideon ensimmäisistä 61 sekunnista mukana oli seitsemän riimua, joista Fury Rune esiintyi kahdesti. Kolmannen videon 39 sekunnissa oli kaksi heijastavaa erikoispainosta. Käsin tarkistettujen rajojen näytteenottoväli oli noin 80–150 ms. Sormet ja heijastukset peittivät painatusta ajoittain.

## Kahden ajon yhteistulos

Ajat ovat yksittäisistä esityskerroista laskettuja mediaaneja videon kellolla. Kolme ensimmäistä aikasaraketta alkavat samasta näkyvyysjakson alusta. Viimeinen aikasarake sisältää vain parit, joissa sama oikea painos ensin ehdotettiin ja sitten hyväksyttiin. Mediaaneja ei voi laskea yhteen.

| Ryhmä | Versio | Ensiehdotus | Oikea ehdokas | Hyväksyntä | Oikeasta ehdokkaasta hyväksyntään | Väärä ensiehdotus | Hyväksytty ajoissa |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Tavalliset kortit | Lähtö | 579 ms | 605 ms | 712 ms | 113 ms | 2/20 | 20/20 |
| Tavalliset kortit | Uusi | 508 ms | 562 ms | 651 ms | 88 ms | 1/20 | 20/20 |
| Tavalliset riimut | Lähtö | 1 205 ms | 1 216 ms | 3 004 ms | 1 735 ms | 1/14 | 12/14 |
| Tavalliset riimut | Uusi | 733 ms | 911 ms | 2 308 ms | 1 300 ms | 3/14 | 14/14 |
| Erikoisriimut | Lähtö | 1 957 ms | 1 957 ms | 7 243 ms | 5 722 ms | 0/4 | 3/4 |
| Erikoisriimut | Uusi | 1 594 ms | 1 594 ms | 6 556 ms | 4 883 ms | 0/4 | 4/4 |

Oikea ehdokas löytyi kaikissa 38 jaksossa kummallakin versiolla. Merkityissä jaksoissa ei ollut vääriä hyväksyntöjä eikä kaksoishyväksyntöjä. Uuden version neljä väärää ensiehdotusta tulivat näkyvyysrajan lähellä. Jokaisessa lähdekuvan ikä oli suurempi kuin jakson alusta kulunut videoaika. Kortinvaihto on siten yksi mahdollinen selitys. Väärät ehdotukset on laskettu mukaan sellaisina kuin ne julkaistiin.

Ensimmäisen videon alussa jo näkyvä RAD-123/167 jäi merkintöjen ulkopuolelle. Se hyväksyttiin molemmissa lähtöajoissa ja yhdessä uuden version ajossa. Lähtöversion toisella ajolla RAD-R06 hyväksyttiin noin 116 ms merkityn jakson jälkeen, RAD-R04 jäi väliin. Ensimmäisellä lähtöajolla erikoisriimu RAD-R04a jäi väliin.

## Toistettavuus ja rajat

| Ryhmä | Oikean ehdokkaan mediaanit ennen | Oikean ehdokkaan mediaanit nyt | Ajoissa ennen | Ajoissa nyt |
| --- | ---: | ---: | ---: | ---: |
| Tavalliset kortit | 628 ja 529 ms | 596 ja 420 ms | 10 ja 10 | 10 ja 10 |
| Tavalliset riimut | 1 173 ja 1 281 ms | 749 ja 936 ms | 7 ja 5 | 7 ja 7 |
| Erikoisriimut | 2 141 ja 1 885 ms | 1 737 ja 1 508 ms | 1 ja 2 | 2 ja 2 |

**Koko sekavideon lisäajo** kesti 93,25 sekuntia. Alkuperäisen lokin 18 hyväksyntää toistuivat samassa järjestyksessä, joista 16 enintään kahden sekunnin erolla alkuperäiseen. Kaikille seitsemälle riimulle löytyi oikea ehdokas, mediaani oli 787 ms. Kuusi hyväksyttiin merkityn ajan sisällä. Body Rune RAD-R04 hyväksyttiin 51 ms myöhässä, mikä on alle merkintöjen näytteenottovälin. Raja pidettiin silti ennallaan. Videon loppuosan 11 muuta hyväksyntää tarkistettiin lokista, eikä niille tehty käsin näkyvyysmerkintöjä. Lisäajo on erillinen kahden ajon vertailusta.

Hyväksynnän mediaani riippuu siitä, mitkä kortit saatiin luettua. Kun vertailuun otetaan vain kaikissa neljässä ajossa hyväksytyt viisi tavallista riimujaksoa, mediaani muuttui 3,63 sekunnista 3,46 sekuntiin. Erikoispainoksista yhteinen oli vain Order Rune RAD-R06a, jonka vastaavat ajat olivat 7,59 ja 6,56 sekuntia. Uuden version Body Rune RAD-R04a hyväksyttiin 7,48 ja 3,03 sekunnissa. Viive vaihtelee edelleen paljon.

Erillisessä [ruutuvertailussa](scanner-experiments.md#fixed-frame-comparison) 29 identtisellä lähdekuvalla ehdokkaat ja kuvatarkistuksen tulokset täsmäsivät. Vertailukelpoisissa 28 kuvassa paikannuksen ja kuvatarkistuksen yhteenlaskettu mediaani oli ennen 389,4 ms ja nyt 408,5 ms. Ruutukohtaisten erojen mediaani oli +2,5 ms. Yksittäisen kuvan käsittely ei tässä kokeessa nopeutunut. Videotestissä myös ruudun valinta, jonotus, liike ja päällekkäin tehtävä työ vaikuttavat tulokseen.

Samoja tallenteita käytettiin kehityksen aikana. Esimerkiksi yhdessä väliversiossa tavallisista riimuista hyväksyttiin ajoissa vain 4/7. Lopputulos perustuu 19 jakson kahteen toistoon, eikä niistä voi päätellä yleistä osumatarkkuutta tai fyysisen kameran viivettä. Tavallisten korttien 43 ms ero jää alle näkyvyysrajan näytteenottovälin. Seuraava riippumaton tarkistus kannattaa tehdä eri sarjoja sekoittavalla videolla, jossa on myös saman kuvituksen eri painoksia.

## Tunnistusketjun muutokset

- [Paikannin](../src/lib/yoloDetector.js) ajaa saman ONNX-mallin taustasäikeellä ja kierrättää syötepuskurin. Häiriötilanteessa se voi palata pääsäikeelle. [Kameran](../src/hooks/useCamera.js) vaihto mitätöi vanhat kuvat heti.
- [Kuvavertailu](../src/workers/cardVisual.worker.js) purkaa saman vertailukuvan kerran pyyntöä kohden ja käyttää sitä eri maskeihin. Riimuosuman jälkeen se voi valmistella paikallisia riimukuvia yksi kerrallaan enintään 96 piirrejoukon välimuistissa. Kamera-aineistoa ei tallenneta tähän välimuistiin.
- [Vakaan riimun sijainti](../src/hooks/useCardDetection.js) voidaan käyttää kerran uudelleen enintään sekunnin sisällä, kun kuvan muutos on hyvin pieni ja uusi kuva on enintään 150 ms vanha. Kuva ja kilpailevat painokset arvioidaan aina uudestaan. Jo hyväksytyn, paikallaan pysyvän kortin turhia paikannuksia ohitetaan enintään 350 ms kerrallaan.
- [Tekstinluku](../src/lib/cardTextReader.js) kokeilee leveämpää sarjatunnusta samalla yritysmäärällä ja säilyttää alkuperäisen kirjainkorkeuden tarkistuksen. Selvästi luetun toisen kortin numero tai eri painoksen tunnus estää ristiriitaisen hyväksynnän. Jaetun kuvituksen riimulta vaaditaan edelleen kaksi eri kuvaa, luotettava nimi ja sarja sekä painoksen erottava kuvatarkistus. Samassa sarjassa epäselvä painos vaatii täydellisen koodin.
- [Mittausohje](scanner-experiments.md#measuring-time-from-card-presentation) kuvaa merkintätiedoston ja komennot. Kuvat, videot ja yksityiset lokit jätettiin julkisen lähdekoodin ulkopuolelle.

## Tarkistukset

Projektin tarkistus läpäisi 325 JavaScript-testiä, kaksi aineistotestiä, tuotantokoonnin, Rust-käännöstarkistuksen ja 12 Rust-testiä. Lisäksi läpäistiin seitsemän paikallista kuvatestiä ja kolme Python-testiä. Digitaalisten korttien selaintesti tarkisti molemmat mallit sekä tietojen siirron, palauttamisen ja uudelleenlatauksen. Tallennevertailussa tarkistettiin, että jokainen hyväksyntä tallentui erillisen testiprofiilin tietokantaan. Asennettua sovellusta tai käyttäjän kokoelmaa ei muutettu.
