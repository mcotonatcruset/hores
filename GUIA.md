# Hores – guia d'instal·lació

App web instal·lable (PWA) per fitxar entrada/sortida, veure les hores a recuperar,
festius de Girona i vacances. Gratis, sense App Store.

## 1. Publicar-la a GitHub Pages (gratis)

1. Crea un compte a https://github.com (si no en tens).
2. Crea un repositori nou, p. ex. `hores` (públic).
3. Puja-hi tots els fitxers d'aquesta carpeta (botó **Add file → Upload files**),
   inclosa la carpeta `icons/`. No cal pujar `.claude/`.
4. Al repositori: **Settings → Pages → Branch: `main` / root → Save**.
5. En 1–2 minuts tindràs l'app a https://mcotonatcruset.github.io/hores/.

## 2. Instal·lar-la a l'iPhone

1. Obre l'enllaç amb **Safari** (no Chrome).
2. Botó **Compartir** → **Afegir a la pantalla d'inici** → Afegir.
3. Obre-la des de la icona "Hores": va a pantalla completa i funciona sense connexió.

Ja és usable així: les dades es guarden al mòbil. Fes de tant en tant
**Ajustos → Exporta les dades** com a còpia de seguretat.

## 3. (Opcional) Sincronització amb Firebase (pla Spark, gratis i sense targeta)

1. https://console.firebase.google.com → **Afegeix un projecte** (pots desactivar Analytics).
2. **Authentication → Comença → Mètodes d'inici de sessió**: activa **Google** i
   **Correu electrònic/contrasenya**.
3. **Authentication → Configuració → Dominis autoritzats → Afegeix** `mcotonatcruset.github.io`.
4. **Firestore Database → Crea una base de dades** (ubicació `eur3` o `europe-west`, mode producció).
5. **Firestore → Regles**, enganxa això i **Publica**:

   ```
   rules_version = '2';
   service cloud.firestore {
     match /databases/{database}/documents {
       match /users/{uid} {
         allow read, write: if request.auth != null && request.auth.uid == uid;
       }
     }
   }
   ```

6. **Configuració del projecte (⚙️) → Les teves apps → Web (</>)** → registra l'app
   i copia l'objecte `firebaseConfig`.
7. Enganxa'l a `firebase-config.js` (substituint `null`) i torna'l a pujar a GitHub.
8. Puja la versió a `sw.js` (`hores-v1` → `hores-v2`) perquè l'iPhone agafi el canvi.
9. A l'app: **Ajustos → Sincronització → Entra amb Google**. Si des de l'app
   instal·lada Google no s'obre bé, fes servir **correu i contrasenya** (més fiable a l'iPhone).

La `apiKey` de Firebase no és secreta: la seguretat la donen les regles del pas 5.

## 4. Fitxar amb un adhesiu NFC

Un toc del mòbil a l'adhesiu: el primer del dia apunta l'**entrada**, els següents la **sortida**
(l'últim toc és el que compta). Tocs a menys de 5 minuts de l'entrada s'ignoren.

1. Compra un adhesiu NFC **NTAG213 o NTAG215** (un parell d'euros) i enganxa'l a la feina.
2. Obre https://mcotonatcruset.github.io/hores/ a **Safari** (no a l'app) i a **Ajustos → Entra amb Google**.
   Cal perquè Dreceres obre els enllaços a Safari.
3. App **Dreceres → Dreceres → +**, posa-li nom "Fitxar" i afegeix aquestes accions:
   1. **Data actual**
   2. **Formatar la data** → Format: Personalitzat → `HH:mm`
   3. **Data actual**
   4. **Formatar la data** → Personalitzat → `yyyy-MM-dd`
   5. **Text**: `https://mcotonatcruset.github.io/hores/?nfc=1&hora=` + *Data formatada* (pas 2)
      + `&data=` + *Data formatada* (pas 4)
   6. **Obrir URL** amb el *Text* anterior

   Versió curta: només **Obrir URL** amb `https://mcotonatcruset.github.io/hores/?nfc=1`
   (pren l'hora quan carrega la pàgina, no la del toc).
4. Afegeix-hi el disparador NFC (**iOS 27**: l'automatització va dins la mateixa drecera):
   mantén premuda la drecera → **Editar → Automatització → NFC → Escaneja** i apropa el mòbil
   a l'adhesiu. Desactiva **Notificació** si no vols l'avís a cada toc.
   A iOS 26 o anterior: **Automatització → + → NFC**, tria **Executar immediatament** → Següent
   i assigna-hi la drecera "Fitxar".
5. Prova-ho: toca l'adhesiu (mòbil desbloquejat), s'obrirà Safari i veuràs "Entrada HH:MM".
   El primer cop iOS pot demanar permís per obrir l'enllaç.

L'hora es pren en el moment del toc. Sense connexió no fitxa (per no trepitjar el núvol): apunta-ho a mà.

## 5. Fitxar amb NFC sense obrir Safari (recomanat)

La drecera escriu el toc directament a Firebase, sense obrir cap pestanya. L'app l'aplica
quan l'obris (o a l'instant si ja està oberta). Cal tenir la sincronització activada.

1. A l'app: **Ajustos → Sincronització → Configura la drecera NFC**. Surten 4 valors per copiar.
   El **refresh_token** dona accés a les teves dades: no el comparteixis.
2. **Dreceres → +** ("Fitxar"), accions:
   1. **Data actual** → **Formatar la data** → Format **ISO 8601** amb **Incloure l'hora ISO 8601** activat
      (també val Personalitzat `yyyy-MM-dd HH:mm`)
   2. **Obtenir contingut de l'URL** → *URL 1* · Mètode **POST** · Cos **Formulari**:
      dos camps de tipus Text: `grant_type` = `refresh_token`, `refresh_token` = (el valor copiat).
      Capçaleres: cap.
   3. **Obtenir valor del diccionari** → clau `id_token` (del *Contingut de l'URL*)
   4. **Text** → enganxa el *Text (cos de la URL 2)* i substitueix `DATA` per la *Data formatada*
   5. **Obtenir contingut de l'URL** → *URL 2* · Mètode **POST** ·
      Capçaleres: `Authorization` = `Bearer ` + *Valor del diccionari*, `Content-Type` = `application/json` ·
      Cos **Fitxer** (no té clau: és un sol camp) → toca'l i tria la variable *Text* del pas 4.
      No facis servir el cos JSON: no admet aquest text tal qual.
   6. (Opcional) **Mostrar notificació** "Fitxat ✅"
3. Assigna-hi el disparador NFC com a l'apartat 4 (pas 4) i desactiva la notificació.
4. Si la pegatina té un URL gravat, esborra-la (p. ex. amb NFC Tools): si no, l'iPhone obrirà Safari igualment.

Si canvies la contrasenya o esborres el compte, el token deixa de funcionar: torna a copiar-lo.

## Com funciona

- **Saldo diari** = (sortida − entrada − pausa) − hores de l'horari. El saldo és acumulat i continu.
- Els dies sense fitxar no compten (ni a favor ni en contra).
- Mentre has entrat i no has sortit, **Avui** et diu a quina hora sortir per quadrar el dia
  i per quedar a zero del tot.
- **Horaris**: Hivern (per defecte) i Estiu (activa'l i posa'n les dates `MM-DD`).
- **Festius**: Girona ciutat 2026 i 2027 inclosos. Les festes locals de Girona 2027 encara no
  s'havien publicat: afegeix-les a **Ajustos → Festius** quan surtin (normalment Sant Narcís, 29/10).
  També hi pots afegir ponts o dies d'empresa.
- **Vacances**: 22 dies laborables/any; toca els dies al calendari per marcar-los.
  "Dies ja fets abans de l'app" (2026 = 10, revisa-ho) compta els d'abans.

## Nota: AWS

AWS ofereix des del 16/09/2026 l'alta **"Sign up for AWS (new)"** sense targeta (amb Google,
GitHub, Apple o Amazon), però el pla gratuït caduca als **6 mesos** o en acabar els crèdits
(100 $ + fins a 100 $ més), i després cal targeta. Per això s'ha triat Firebase Spark.
