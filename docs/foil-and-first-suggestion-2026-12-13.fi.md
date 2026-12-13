# Heijastavat erikoisriimut ja ensiehdotus 13.12.2026

**Heijastavien riimujen ensimmäisen oikean ehdotuksen mediaani lyheni 1,44 sekunnista 1,34 sekuntiin.** Uusi versio hyväksyi kaikki neljä esityskertaa. Body Runen hitaampi hyväksyntä vei yhä 7,35 sekuntia. Koko vertailun 38 ensiehdotuksesta oikeita oli lähtöversiossa 34 ja muutosten jälkeen 38. Nopeassa korttisarjassa kolme hyväksyntää jäi väliin.

## Koeasetelma

Vertasin muutosta [edellisen kierroksen](candidate-and-rune-benchmark-2026-12-13.fi.md) lopun paikalliseen lähdekoodiin. Otin siitä kopion ennen ensimmäistä muutosta ja ajoin myös lähtömittaukset uudelleen. Molemmille versioille tehtiin oma testikoonti. Käytin samoja etukäteen merkittyjä jaksoja, normaalinopeutta, erillisiä Edge-istuntoja, Q8-mallia, RAD-suodatinta ja 1 408 kortin tietokantaa. Vaihdoin videoiden ajojärjestystä. Merkittyjä tunnisteita käytettiin vain tulosten tarkistamiseen.

Kummallakin versiolla toistettiin kaksi kertaa nopea korttisarja (30 s, 10 vaihtoa), tavallisten riimujen sarja (61 s, seitsemän jaksoa, joista kaksi samasta painoksesta) ja kaksi heijastavaa riimua (39 s). Yhteensä 38 havaintoa versiota kohti sisältää siis 19 eri jaksoa kahdesti. Riimujen kuvausolosuhteet, laite ja käyttäjä eivät vaihdu.

## Mitä muuttui

- Skanneri poistaa kohinaa riimun yläosan laajasta rajauksesta ja löytää siitä enintään 850 piirrepistettä. Alkuperäinen rajaus ja koko kortin vertailu säilyvät. Uusi sovitus yhdistää saman kuvan eri rajauksista löydettyjä pistepareja. Se jättää lisäpisteen pois, jos se on enintään kahden pikselin päässä aiemmasta pisteestä joko kamerakuvassa tai vertailukuvassa.
- Jokainen samanniminen painos tarkistetaan, myös suodattimen ulkopuolelta. Vahvin kilpaileva osuma huomioidaan kaikista rajauksista. Skanneri voi säilyttää kahdessa haussa kärkeen nousseen riimun alustavana ehdotuksena. Vahvistuksen rajat ja erillisten kuvien vaatimus säilyivät.
- Automaattiskannauksessa kuvavertailu voi alkaa paikantimen toisen yrityksen aikana. Tulos kelpaa vain voittaneelle rajaukselle samasta kuvasta. Jos ensimmäinen vahva vertailu vie pitkään, puskurista voi valita enintään 350 ms vanhan kuvan. Sen on oltava otettu enintään sekunnin kuluttua ensimmäisestä. Samankaltaisista käyttökelpoisista kuvista etusijalla on valotukseltaan ja yksityiskohdiltaan lähin.
- Kun jo hyväksytty kortti vaihtuu, skanneri voi pyytää kerran uuden kuvan. Ehtona on joko kokonaan ilman yhteensopivia pisteitä jäänyt vertailu tai heikko ehdotus eri riimuperheestä kuin se, jonka kuvitus tarkistettiin. Seuraava yritys samassa näkymässä käsitellään tavallisesti.

## Tulosten tulkinta

Aika alkaa hetkestä, jolloin kortin etupuoli näkyy kokonaan. Ensiehdotus tarkoittaa ensimmäistä skannerin julkaisemaa tunnistetta, oikea ehdokas ensimmäistä oikean painoksen tunnistetta ja hyväksyntä automaattista lukitusta. Kaikki mitataan videon kellolla. Kuvaushetki on videosta kameran näytteenoton yhteydessä luettu aika. Väärä ensiehdotus lasketaan virheeksi myös silloin, kun kuva otettiin ennen merkittyä alkua. Käsin asetettujen rajojen näytteenottoväli on noin 80–150 ms.

Mediaanit lasketaan havaintokohtaisista ajoista. Hyväksynnän ja ehdokkaasta hyväksyntään kuluvan ajan mediaaneissa ovat mukana vain onnistuneet jaksot. Mediaaneja ei voi laskea yhteen.

| Ryhmä | Versio | Ensiehdotus | Oikea ehdokas | Hyväksyntä | Oikeasta ehdokkaasta hyväksyntään | Oikea ensiehdotus | Hyväksytty ajoissa |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Erikoisriimut | Lähtö | 1 443 ms | 1 443 ms | 7 203 ms | 5 370 ms | 4/4 | 3/4 |
| Erikoisriimut | Uusi | 1 342 ms | 1 342 ms | 3 485 ms | 2 086 ms | 4/4 | 4/4 |
| Tavalliset riimut | Lähtö | 738 ms | 759 ms | 2 372 ms | 1 486 ms | 11/14 | 14/14 |
| Tavalliset riimut | Uusi | 878 ms | 878 ms | 2 767 ms | 2 128 ms | 14/14 | 14/14 |
| Nopea korttisarja | Lähtö | 406 ms | 430 ms | 535 ms | 101 ms | 19/20 | 20/20 |
| Nopea korttisarja | Uusi | 497 ms | 497 ms | 540 ms | 123 ms | 20/20 | 17/20 |

Kummassakaan versiossa ei ollut vääriä hyväksyntöjä eikä kaksoishyväksyntöjä merkityissä jaksoissa. Nopea sarja alkoi valmiiksi näkyvällä RAD-123/167-kortilla. Se hyväksyttiin jokaisen ajon alussa merkittyjen jaksojen ulkopuolella.

Lähtöversion neljä väärää ensiehdotusta tulivat kuvista, jotka otettiin 45–235 ms ennen merkittyä alkua. Myös viisi oikeaa ensiehdotusta kummassakin versiossa tuli ennen merkintää kuvatuista ruuduista. Uusi versio pyysi kortinvaihdossa kerran uuden kuvan yhteensä viidessä tilanteessa. Niistä neljässä ei löytynyt yhtään yhteensopivaa piirrepistettä ja yhdessä värivertailu ehdotti tarkistetun riimuperheen ulkopuolista korttia. Ajojen välillä käsiteltiin osittain eri kuvia, joten jokaisen korjaantuneen ehdotuksen syytä ei voi osoittaa tästä vertailusta.

### Heijastavat riimut erikseen

| Painos | Versio | Ensimmäinen oikea ehdotus, ajot 1 ja 2 | Hyväksyntä, ajot 1 ja 2 |
| --- | --- | ---: | ---: |
| Order Rune RAD-R06a | Lähtö | 1 833 ja 1 393 ms | 7 203 ja 2 121 ms |
| Order Rune RAD-R06a | Uusi | 1 545 ja 1 427 ms | 2 033 ja 4 938 ms |
| Body Rune RAD-R04a | Lähtö | 1 351 ja 1 493 ms | jäi väliin ja 7 305 ms |
| Body Rune RAD-R04a | Uusi | 1 172 ja 1 256 ms | 7 349 ja 1 917 ms |

Molemmat painokset ehdotettiin heti oikein kaikissa lähtö- ja uusinta-ajoissa. Body Runen hyväksyntä nopeutui toisessa ajossa selvästi. Ensimmäisessä uudessa ajossa hyväksyntään meni edelleen yli seitsemän sekuntia. Molemmilla versioilla hyväksytyissä kolmessa vastaavassa jaksossa hyväksynnän mediaani muuttui 7 203 millisekunnista 2 033 millisekuntiin. Näin pienestä otoksesta ei voi päätellä tyypillistä viivettä muille käyttäjille.

Uusissa erikoisriimuajoissa 49 havaintoa 86 ajoitetusta havainnosta hyödynsi paikantimen toisen yrityksen aikana aloitettua kuvavertailua. Kuvavertailun oma aikamittari näyttää tällöin vain paikannuksen jälkeen jäljellä olevan ajan. Tekstintunnistuksen aikakatkaisuja oli erikoisriimuvideoilla lähtöajoissa yhteensä kolme ja uusissa yhdeksän. Samassa ajassa skanneri ehti käsitellä enemmän ruutuja. Nämä määrät kuvaavat kaikkia videon yrityksiä, myös hyväksynnän jälkeisiä.

## Samojen kuvien vertailu

Tarkistin 91 videoruutua molemmilla versioilla. Kuvapikselien tarkisteet, tunnisteet, videoajat ja asetukset täsmäsivät pareittain. Erillinen näyte koostui saman videon muista ajanhetkistä. Näissä testeissä paikannin ja kuvavertailu käsittelivät yhden kuvan kerrallaan ilman tekstitunnistusta, perspektiivin jälkikorjausta tai automaattista hyväksyntää. Vahva osuma tarkoittaa yhden kuvan itsenäistä geometrista tunnistusta.

| Aineisto | Ruutuja | Oikea ehdotus ennen → nyt | Vahva osuma ennen → nyt |
| --- | ---: | ---: | ---: |
| Body Rune, säätöaineisto | 20 | 19 → 20 | 4 → 10 |
| Body Rune, erillinen näyte | 18 | 17 → 17 | 4 → 6 |
| Order Rune, säätöaineisto | 12 | 10 → 10 | 9 → 9 |
| Order Rune, erillinen näyte | 14 | 9 → 9 | 9 → 9 |
| Tavalliset riimut | 27 | 27 → 27 | 0 → 0 |

Body Runen kohdalla 27,5 sekunnin ruudun väärä RAD-132/167 vaihtui oikeaan RAD-R04a-painokseen. Muut puuttuvat ehdotukset jäivät puuttumaan kummallakin versiolla. Tavallisten riimujen jaettu kuvitus edellyttää painoksen vahvistamista tekstistä. Yksikään 27 vertailukuvasta ei saanut itsenäistä vahvistusta väärälle erikoispainokselle.

## Ohitukset ja erillinen lisäajo

Ensimmäisessä nopeassa sarjassa RAD-099/167, RAD-024/167 ja RAD-054/167 jäivät hyväksymättä. Niiden ensimmäiset ehdotukset olivat oikein. Paikantimen keskimääräinen käsittelyaika oli ensimmäisessä uudessa ajossa 160 ms, toisessa 119 ms ja lähtöajoissa 106 ms. Yksittäisessä kuvassa paikannus vei jopa 760 ms. Kuormituksen, valikoituneiden kuvien ja toteutuksen vaikutusta ei voi täysin erottaa. Uusien tavallisten riimujen hyväksyntämediaanit olivat ajokohtaisesti 1,64 ja 2,90 sekuntia. Seuraavaksi kannattaa selvittää tavallisten korttien ja riimujen vaihtelua sekä heijastavan Body Runen toisen vahvan kuvan löytämistä.

Kahden vertailuajon jälkeen testeissä löytyi virhe, kun tunnistimelle annettiin valmiiksi rajattu kuva ilman alkuperäistä kamerakuvaa. Korjauksen jälkeen tein vielä erillisen nopean sarjan ja erikoisriimujen tarkistusajon. Kaikki 12 ensiehdotusta ja hyväksyntää olivat oikein. Nopean sarjan oikean ehdokkaan mediaani oli 424 ms ja hyväksynnän 530 ms. Order Rune hyväksyttiin 1,83 sekunnissa ja Body Rune 8,72 sekunnissa. Lisäajoa ei yhdistetty taulukon tuloksiin.

## Toistaminen ja rajoitukset

[Toisto-ohjeessa](scanner-experiments.md) kuvataan komentojen `npm run test:recording` ja `npm run test:frames` käyttö. Merkitse jokaisen kortin tarkka painos sekä näkyvyyden alku ja loppu ennen vertailua. Käytä samoja aikarajoja molemmille versioille. Tallenteet ja merkinnät pysyvät paikallisina.

Kameran suoratoistoa, uuden laitteen tarkennusta tai fyysisen kameran todellista viivettä ei testattu. Digitaalisten korttien toisto ja yksittäisten kuvien vertailu eivät korvaa tätä mittausta.
