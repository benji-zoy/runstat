import { Component, computed, input } from '@angular/core';
import type { CardType, RunnerCard } from '../../engine/runner-card';

/** Repères de chaque mascotte : yeux (gauche, droit, hauteur, rayon), haut de la tête, bandeau, couleur des paupières */
const FACE: Record<CardType, { l: number; r: number; y: number; eye: number; top: number; band: number; path: string; skin: string }> = {
  route: { l: 134, r: 166, y: 88, eye: 10, top: 52, band: 66, path: 'M116 73q34-15 68 0', skin: '#66748f' },
  trail: { l: 131, r: 169, y: 96, eye: 7, top: 68, band: 70, path: 'M117 77q33-17 66 0', skin: '#a87a50' },
  ultra: { l: 130, r: 170, y: 94, eye: 14, top: 58, band: 62, path: 'M103 65q47-8 94 0', skin: '#94704f' },
  fond: { l: 131, r: 169, y: 88, eye: 9, top: 58, band: 66, path: 'M117 73q33-17 66 0', skin: '#c9935a' },
  tapis: { l: 131, r: 169, y: 93, eye: 8, top: 52, band: 66, path: 'M107 73q43-18 86 0', skin: '#c98540' },
  vitesse: { l: 131, r: 169, y: 91, eye: 9, top: 48, band: 63, path: 'M107 72q43-20 86 0', skin: '#d99a35' },
  regulier: { l: 127, r: 173, y: 90, eye: 15, top: 44, band: 58, path: 'M107 65q43-16 86 0', skin: '#a83c30' },
  voyageur: { l: 133, r: 167, y: 84, eye: 10, top: 48, band: 61, path: 'M116 67q34-14 68 0', skin: '#c5ccd4' },
};

/** Ciel de jour de chaque décor */
const DAY: Record<CardType, string> = {
  route: '#bfe0ff', trail: '#c8ecdb', ultra: '#c3cdf5', fond: '#ffd9a0', tapis: '#bfe0ff', vitesse: '#ffd9cf', regulier: '#d3f0f7', voyageur: '#b5e6f5',
};

/**
 * Illustration d'une carte de coureur, par calques : ciel (moment, météo), décor du type, saison, aura du stade, mascotte
 * (ton drôle) ou coureur (ton sérieux), expression, accessoire. Le cadre de la carte rogne le haut et le
 * bas (visible : y de 17 à 183). Couleurs fixes, quel que soit le thème : c'est une image
 * faite pour être partagée. Aplats seulement, sans dégradé ni pseudo-élément, pour que l'export (`ui/snapshot.ts`) la
 * rende à l'identique.
 */
@Component({
  selector: 'app-card-art',
  template: `
    <svg viewBox="0 0 300 200" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <!-- Ciel -->
      <rect width="300" height="200" [attr.fill]="sky()" />
      @if (card().moment === 'night') {
        <path d="M30 30h.1M74 52h.1M112 22h.1M168 34h.1M196 70h.1M46 82h.1M270 92h.1M140 60h.1" stroke="#fff" stroke-width="3.5" stroke-linecap="round" />
      }
      @if (card().moment === 'dawn') {
        <circle cx="66" cy="92" [attr.r]="hot() ? 46 : 32" fill="#ff8f5c" />
      }

      <!-- Décor -->
      @switch (type()) {
        @case ('route') {
          <path d="M0 150V84h26V62h30v34h22V48h34v52h26V74h30v30h24V56h32v36h22V70h28v26h26v54z" fill="#8fb4dc" />
          <path d="M0 150v-34h38v-18h32v26h46v-18h30v20h44v-26h36v24h34v-14h40v40z" fill="#6a93c4" />
          <path d="M0 146h300v54H0z" fill="#3b4252" />
          <path d="M8 172h38M78 172h38M148 172h38M218 172h38M288 172h12" stroke="#f2f3f5" stroke-width="5" />
        }
        @case ('trail') {
          <path d="M0 150L62 58l34 44 46-72 58 86 34-40 66 74v50H0z" fill="#5f9c85" />
          <path d="M62 58l15 20-12 6-9-5-10 5zM142 30l20 30-12 8-9-9-9 9-10-7z" fill="#fff" />
          <path d="M0 158q70-34 150-12t150-14v68H0z" fill="#2f6b4f" />
          <path d="M108 200q18-22 52-26t40-24" stroke="#e6d3a3" stroke-width="7" fill="none" stroke-linecap="round" />
          <path d="M28 156l11-30 11 30zM256 150l12-34 12 34zM236 156l8-24 8 24z" fill="#1f4d38" />
        }
        @case ('ultra') {
          <path d="M0 146l54-56 38 34 52-66 50 62 40-32 66 60v52H0z" fill="#343b6e" />
          <path d="M0 164q80-26 160-8t140-10v54H0z" fill="#0f1228" />
        }
        @case ('fond') {
          <path d="M0 122q60-24 120-6t180-8v92H0z" fill="#d98345" />
          <path d="M0 200l138-86h24l138 86z" fill="#4a3a3a" />
          <path d="M150 122v10M150 144v14M150 172v20" stroke="#fff0c4" stroke-width="5" />
        }
        @case ('vitesse') {
          <path d="M0 58h300v54H0z" fill="#b9574a" />
          <path d="M12 76h.1M38 88h.1M64 74h.1M92 90h.1M118 76h.1M186 78h.1M212 90h.1M238 75h.1M264 88h.1M288 76h.1" stroke="#ffd9cf" stroke-width="12" stroke-linecap="round" />
          <path d="M0 108h300v92H0z" fill="#d9472f" />
          <path d="M0 122h300M0 143h300M0 168h300" stroke="#fff" stroke-width="3" />
        }
        @case ('regulier') {
          <path d="M0 132q80-22 160-8t140-10v86H0z" fill="#7cc36a" />
          <path d="M40 132V96M262 128V90" stroke="#7a5536" stroke-width="9" />
          <circle cx="40" cy="76" r="32" fill="#4d9a4f" /><circle cx="18" cy="92" r="20" fill="#5fae5c" /><circle cx="262" cy="70" r="30" fill="#4d9a4f" /><circle cx="284" cy="88" r="20" fill="#5fae5c" />
          <path d="M96 200q8-44 54-70 46 26 54 70z" fill="#e9d6a8" />
          <path d="M14 150h48M14 160h48M20 160v14M56 160v14" stroke="#8a5a34" stroke-width="5" />
        }
        @case ('voyageur') {
          <path d="M0 96h300v60H0z" fill="#3f9fc9" />
          <path d="M14 112h26M70 124h30M214 110h24M250 128h34M186 134h20" stroke="#d6f1fb" stroke-width="3.5" stroke-linecap="round" />
          <path d="M34 100h40l-8 12H42z" fill="#a24b3a" /><path d="M52 98V56l24 38zM48 98V66L32 94z" fill="#fff" />
          <path d="M0 148q80-16 156 0t144-6v58H0z" fill="#f3dca4" />
          <path d="M270 200q6-52-6-92" stroke="#8a6238" stroke-width="8" fill="none" />
          <path d="M264 110q-30-14-44 8 26-4 44-8zM264 110q-22-30-46-20 24 6 46 20zM264 110q10-30 34-24-18 8-34 24zM264 110q26-6 36 16-20-10-36-16z" fill="#3f9a62" />
        }
      }
      @if (card().moment === 'night') { <rect width="300" height="200" fill="#141838" fill-opacity="0.5" /> }
      @if (card().moment === 'dawn') { <rect width="300" height="200" fill="#ff8f5c" fill-opacity="0.16" /> }
      @if (card().moment === 'night') {
        <circle cx="248" cy="40" r="20" [attr.fill]="hot() ? '#ffb36b' : '#f4efcf'" /><circle cx="241" cy="34" r="4" fill="#141838" fill-opacity="0.16" /><circle cx="254" cy="47" r="5" fill="#141838" fill-opacity="0.16" />
      } @else if (card().moment === 'day') {
        @if (hot()) { <circle cx="248" cy="44" r="38" fill="#ffb02e" fill-opacity="0.45" /> }
        <circle cx="248" cy="44" [attr.r]="hot() ? 28 : 18" [attr.fill]="hot() ? '#ff9d1f' : '#fff3b8'" />
      }

      <!-- Météo marquante -->
      @switch (card().sky) {
        @case ('heat') {
          <path d="M18 60q8-10 16 0t16 0 16 0M22 78q8-10 16 0t16 0 16 0M214 92q8-10 16 0t16 0 16 0" stroke="#ff7a1f" stroke-width="4" stroke-opacity="0.7" fill="none" stroke-linecap="round" />
        }
        @case ('frost') {
          <path d="M36 34v24M26 40l20 12M46 40L26 52M222 74v20M213 79l18 10M231 79l-18 10M80 24v16M73 28l14 8M87 28l-14 8" stroke="#fff" stroke-width="3" stroke-linecap="round" />
          <path d="M0 0h300v9l-14 14-9-14-16 24-11-24-20 15-13-15H86L72 26 60 9 46 20 34 9 20 30 8 9 0 18z" fill="#e6f7ff" />
        }
        @case ('wind') {
          <path d="M8 46h52q14-2 12-13-4-10-13-5M20 62h72M206 82h50q14 2 12 13-4 9-13 4M216 66h70" stroke="#fff" stroke-width="4.5" stroke-opacity="0.85" fill="none" stroke-linecap="round" />
        }
      }

      <!-- Saison -->
      @switch (card().season) {
        @case ('winter') {
          <path d="M22 66h.1M58 30h.1M84 84h.1M34 112h.1M92 44h.1M212 28h.1M236 94h.1M276 74h.1M216 118h.1M286 30h.1" stroke="#fff" stroke-width="6.5" stroke-linecap="round" />
          <path d="M0 200v-24q32-18 66-2t48 26zM186 200q22-26 52-28t62 6v22z" fill="#fff" />
        }
        @case ('spring') {
          <path transform="translate(0 -10)" d="M20 200v-26M46 200v-18M72 200v-24M232 200v-20M258 200v-28M284 200v-18" stroke="#3c8a43" stroke-width="4" />
          <path transform="translate(0 -10)" d="M20 172h.1M72 174h.1M258 170h.1" stroke="#ff7fae" stroke-width="19" stroke-linecap="round" /><path transform="translate(0 -10)" d="M46 180h.1M232 178h.1M284 180h.1" stroke="#fff" stroke-width="17" stroke-linecap="round" />
          <path transform="translate(0 -10)" d="M20 172h.1M72 174h.1M258 170h.1M46 180h.1M232 178h.1M284 180h.1" stroke="#ffcf3f" stroke-width="7" stroke-linecap="round" />
        }
        @case ('summer') {
          <path d="M30 200v-46M268 200v-40" stroke="#5b8f35" stroke-width="5" />
          <circle cx="30" cy="150" r="17" fill="#ffc21f" /><circle cx="268" cy="156" r="16" fill="#ffc21f" /><circle cx="30" cy="150" r="8" fill="#6b4120" /><circle cx="268" cy="156" r="7.5" fill="#6b4120" />
          <path d="M0 200l6-20 6 20 8-14 6 14 10-18 8 18 8-12 6 12zM224 200l8-16 6 16 10-12 6 12 10-18 8 18 8-14 6 14 8-20 6 20z" fill="#9fb63d" />
        }
        @case ('autumn') {
          <path d="M24 40l12-7 3 13-12 6zM68 72l13-3-2 13-13 2zM30 104l11-8 4 12-11 7zM214 58l13 3-6 12-12-4zM274 96l12-6 2 13-12 5zM222 118l12-4 1 12-12 4z" fill="#e0672a" />
          <path d="M84 34l10-6 4 11-10 6zM50 128l11-4 1 12-12 3zM256 74l11 4-6 10-10-4z" fill="#f2a52c" />
          <path transform="translate(0 -12)" d="M0 214v-28l14-10 10 8 14-12 12 12 14-8 12 14 10 24zM208 214v-14l12-14 12 6 14-14 12 10 16-12 12 12 14-4v30z" fill="#c4521f" />
          <path transform="translate(0 -12)" d="M12 196l12-10 8 10zM52 198l10-12 12 12zM236 198l10-12 12 12zM272 198l8-10 12 10z" fill="#f2a52c" />
        }
      }

      @if (type() === 'tapis') {
          <!-- Salon : la météo et la saison restent derrière les fenêtres -->
          <path fill-rule="evenodd" d="M0 0h300v200H0zM12 14h80v84H12zM208 14h80v84h-80z" fill="#e8d3b8" />
          <path d="M12 14h80v84H12zM208 14h80v84h-80zM52 14v84M248 14v84M12 56h80M208 56h80" stroke="#fff" stroke-width="5" fill="none" />
          <path d="M0 158h300v42H0z" fill="#a9744a" />
          <path d="M74 168h152l24 32H50z" fill="#2b2f3a" />
          <path d="M78 170V112h26M222 170V112h-26" stroke="#59606f" stroke-width="7" fill="none" />
      }

      <!-- Stade « légende » : rayons derrière le personnage -->
      @if (stage() === 2) {
        <path d="M150 100L96-20h34zM150 100L170-20h34zM150 100L-10 40v36zM150 100L310 40v36zM150 100L-10 130v34zM150 100l160 30v34z" fill="#fff6c2" fill-opacity="0.55" />
      }
      @if (card().form === 'up') {
        @if (fun()) {
          <path d="M60 200q-16-42 10-74 4 20 16 26-6-42 20-68 0 56 24 116z" fill="#ff7a1f" /><path d="M240 200q16-42-10-74-4 20-16 26 6-42-20-68 0 56-24 116z" fill="#ff7a1f" />
          <path d="M76 200q-8-24 6-42 6 14 14 16 0-14 8-24l12 50zM224 200q8-24-6-42-6 14-14 16 0-14-8-24l-12 50z" fill="#ffd23f" />
        } @else {
          <path d="M28 72h76M10 98h84M34 124h62" stroke="#ff7a1f" stroke-width="6" stroke-linecap="round" />
        }
      }
      @if (card().gear === 'poles') {
        <path d="M52 194L78 84M248 194L222 84" stroke="#23262e" stroke-width="5" stroke-linecap="round" /><path d="M78 88l4-18M222 88l-4-18" stroke="#c6f432" stroke-width="9" stroke-linecap="round" /><path d="M47 184l14 4M253 184l-14 4" stroke="#23262e" stroke-width="4" stroke-linecap="round" />
      }

      @if (fun()) {
        @if (stage() === 2) { <path d="M110 144L70 200h160l-40-56z" fill="#d6293e" /> }
        @switch (type()) {
          @case ('route') {
            <!-- Pigeon de bitume -->
            <path d="M92 200q0-62 58-66 58 4 58 66z" fill="#8391ab" />
            <path d="M92 200q0-40 22-54l6 54zM208 200q0-40-22-54l-6 54z" fill="#66748f" />
            <path d="M122 108h56l8 40q-36 18-72 0z" fill="#3f9b7a" />
            <path d="M116 138q34 18 68 0l3 12q-37 18-74 0z" fill="#9a6bc9" />
            <circle cx="150" cy="86" r="36" fill="#7585a3" />
            <circle cx="134" cy="88" r="10" fill="#ff9d2e" /><circle cx="166" cy="88" r="10" fill="#ff9d2e" />
            <circle cx="137" cy="89" r="5" fill="#14161c" /><circle cx="163" cy="89" r="5" fill="#14161c" />
            <path d="M141 99h18l-9 20z" fill="#2b2f3a" />
            <path d="M141 99q4-7 9-2 5-5 9 2z" fill="#fff" />
          }
          @case ('trail') {
            <!-- Chamois survolté -->
            <path d="M104 200l22-64h48l22 64z" fill="#8f6440" />
            <path d="M136 66Q134 26 112 24M164 66q2-40 24-42" stroke="#2a201a" stroke-width="9" fill="none" stroke-linecap="round" />
            <path d="M118 84L86 68q2 26 30 32zM182 84l32-16q-2 26-30 32z" fill="#a87a50" />
            <path d="M116 78q34-26 68 0l-8 54q-26 34-52 0z" fill="#d7ae7f" />
            <path d="M124 80l12-4 4 46-10 8zM176 80l-12-4-4 46 10 8z" fill="#3a2a20" />
            <circle cx="131" cy="96" r="7" fill="#fff" /><circle cx="169" cy="96" r="7" fill="#fff" />
            <circle cx="133" cy="97" r="4" fill="#14161c" /><circle cx="167" cy="97" r="4" fill="#14161c" />
            <path d="M141 134q9-6 18 0l-9 9z" fill="#2a201a" />
            <path d="M140 147q10 7 20 0" stroke="#2a201a" stroke-width="3" fill="none" stroke-linecap="round" />
          }
          @case ('ultra') {
            <!-- Hibou des crêtes -->
            <path d="M94 200q-6-70 56-74 62 4 56 74z" fill="#7a5a3e" />
            <path d="M120 200q0-48 30-50 30 2 30 50z" fill="#c9a87c" />
            <path d="M104 78l-4-42 32 20h36l32-20-4 42q4 58-46 60-50-2-46-60z" fill="#94704f" />
            <circle cx="130" cy="94" r="22" fill="#f1dfc0" /><circle cx="170" cy="94" r="22" fill="#f1dfc0" />
            <circle cx="130" cy="94" r="14" fill="#ffc02e" /><circle cx="170" cy="94" r="14" fill="#ffc02e" />
            <circle cx="130" cy="94" r="7" fill="#14161c" /><circle cx="170" cy="94" r="7" fill="#14161c" />
            <path d="M114 82h32M154 82h32" stroke="#94704f" stroke-width="8" />
            <path d="M143 104h14l-7 16z" fill="#e8872b" />
          }
          @case ('fond') {
            <!-- Dromadaire des longues lignes -->
            <path d="M176 200q0-62 48-62t52 62z" fill="#b98247" />
            <path d="M118 200l10-86h44l14 86z" fill="#c9935a" />
            <path d="M118 62l-20-14q-2 20 18 26zM182 62l20-14q2 20-18 26z" fill="#b98247" />
            <path d="M114 74q36-38 72 0l-6 34q12 14 4 28-34 26-68 0-8-14 4-28z" fill="#d9a76c" />
            <path d="M118 116q32-16 64 0 10 14 2 22-34 24-68 0-8-8 2-22z" fill="#ecc592" />
            <path d="M138 120l5 5M162 120l-5 5" stroke="#5c3d1e" stroke-width="4" stroke-linecap="round" />
            <path d="M130 136q20 12 40-2" stroke="#5c3d1e" stroke-width="4" fill="none" stroke-linecap="round" />
            <path d="M112 78h76v6q-2 20-20 20-14 0-18-16-4 16-18 16-18 0-20-20z" fill="#14161c" />
            <path d="M122 84l10 0-6 12zM160 84h10l-6 12z" fill="#fff" fill-opacity="0.35" />
          }
          @case ('vitesse') {
            <!-- Guépard de piste -->
            <path d="M100 200q4-58 50-60 46 2 50 60z" fill="#eda73c" />
            <path d="M118 184h.1M136 168h.1M164 170h.1M182 186h.1M150 188h.1" stroke="#3a2412" stroke-width="10" stroke-linecap="round" />
            <circle cx="112" cy="56" r="15" fill="#3a2412" /><circle cx="188" cy="56" r="15" fill="#3a2412" />
            <circle cx="114" cy="58" r="9" fill="#eda73c" /><circle cx="186" cy="58" r="9" fill="#eda73c" />
            <path d="M102 92q0-46 48-46t48 46q0 56-48 56t-48-56z" fill="#f7bd55" />
            <path d="M150 104q26 2 24 20-8 18-24 18t-24-18q-2-18 24-20z" fill="#fff4de" />
            <path d="M118 88l22-4-8 14zM182 88l-22-4 8 14z" fill="#14161c" />
            <path d="M135 97q-6 18 0 32M165 97q6 18 0 32" stroke="#3a2412" stroke-width="5" fill="none" stroke-linecap="round" />
            <path d="M141 108h18l-9 10z" fill="#3a2412" />
            <path d="M138 126q12 10 24 0" stroke="#3a2412" stroke-width="3.5" fill="none" stroke-linecap="round" />
            <path d="M110 108h.1M190 108h.1M116 122h.1M184 122h.1" stroke="#3a2412" stroke-width="7" stroke-linecap="round" />
          }
          @case ('regulier') {
            <!-- Fourmi du quotidien -->
            <path d="M106 170l-34-14-14 22M194 170l34-14 14 22" stroke="#7a2a22" stroke-width="7" fill="none" stroke-linecap="round" stroke-linejoin="round" />
            <path d="M104 200q0-54 46-56 46 2 46 56z" fill="#a83c30" />
            <path d="M128 52Q122 24 98 22M172 52q6-28 30-30" stroke="#7a2a22" stroke-width="6" fill="none" stroke-linecap="round" />
            <circle cx="97" cy="22" r="6" fill="#7a2a22" /><circle cx="203" cy="22" r="6" fill="#7a2a22" />
            <path d="M100 88q0-46 50-46t50 46q-4 58-50 60-46-2-50-60z" fill="#c94f3f" />
            <circle cx="127" cy="90" r="15" fill="#fff" /><circle cx="173" cy="90" r="15" fill="#fff" />
            <circle cx="131" cy="92" r="7" fill="#14161c" /><circle cx="169" cy="92" r="7" fill="#14161c" />
            <path d="M136 122q14 12 28 0" stroke="#5a1a14" stroke-width="4" fill="none" stroke-linecap="round" />
            <path d="M134 140l8 12M166 140l-8 12" stroke="#7a2a22" stroke-width="6" stroke-linecap="round" />
          }
          @case ('voyageur') {
            <!-- Cigogne sans frontières -->
            <path d="M94 200q0-52 56-54 56 2 56 54z" fill="#fdfdfb" />
            <path d="M94 200q0-40 24-50l8 50zM206 200q0-40-24-50l-8 50z" fill="#23262e" />
            <path d="M130 96h40l6 66q-26 12-52 0z" fill="#fdfdfb" />
            <path d="M112 84q0-38 38-38t38 38q0 32-38 32t-38-32z" fill="#fff" />
            <path d="M112 84q0-38 38-38t38 38q0 32-38 32t-38-32z" stroke="#d7dde3" stroke-width="2.5" fill="none" />
            <circle cx="133" cy="84" r="10" fill="#23262e" /><circle cx="167" cy="84" r="10" fill="#23262e" />
            <circle cx="135" cy="83" r="5" fill="#fff" /><circle cx="169" cy="83" r="5" fill="#fff" />
            <circle cx="136" cy="84" r="2.8" fill="#14161c" /><circle cx="170" cy="84" r="2.8" fill="#14161c" />
            <path d="M139 94q11-7 22 0l-11 62z" fill="#f0622d" />
            <path d="M150 96v54" stroke="#b8431a" stroke-width="2" />
          }
          @case ('tapis') {
            <!-- Hamster de salon -->
            <path d="M92 200q0-58 58-60 58 2 58 60z" fill="#e39a4f" />
            <path d="M116 200q0-40 34-42 34 2 34 42z" fill="#fff1dc" />
            <circle cx="112" cy="60" r="15" fill="#e39a4f" /><circle cx="188" cy="60" r="15" fill="#e39a4f" />
            <circle cx="112" cy="60" r="8" fill="#f7b9a2" /><circle cx="188" cy="60" r="8" fill="#f7b9a2" />
            <path d="M98 100q0-50 52-50t52 50q0 46-52 46t-52-46z" fill="#f0ae62" />
            <circle cx="122" cy="120" r="21" fill="#fff1dc" /><circle cx="178" cy="120" r="21" fill="#fff1dc" />
            <circle cx="131" cy="93" r="8" fill="#14161c" /><circle cx="169" cy="93" r="8" fill="#14161c" />
            <circle cx="134" cy="90" r="2.5" fill="#fff" /><circle cx="172" cy="90" r="2.5" fill="#fff" />
            <path d="M143 107h14l-7 8z" fill="#d9675a" />
            <path d="M143 121h14v12h-14z" fill="#fff" /><path d="M150 121v12" stroke="#c9b79c" stroke-width="1.5" />
            <path d="M138 119q6 5 12 0 6 5 12 0" stroke="#7a4a20" stroke-width="3" fill="none" stroke-linecap="round" />
          }
        }
        <!-- Bandeau : blanc au début, volt ensuite -->
        <path [attr.d]="face().path" [attr.stroke]="band()" stroke-width="11" fill="none" />
        <!-- Expression : la forme de l'année -->
        @switch (card().form) {
          @case ('up') { <path [attr.d]="brows(5, 0)" stroke="#14161c" stroke-width="5" stroke-linecap="round" /> }
          @case ('steady') { <path [attr.d]="brows(2, 2)" stroke="#14161c" stroke-width="4" stroke-linecap="round" /> }
          @case ('rest') {
            @if (type() !== 'fond') { <path [attr.d]="lids()" [attr.fill]="face().skin" /> }
            <path d="M206 62h13l-13 15h13M228 38h17l-17 20h17" stroke="#fff" stroke-width="7" fill="none" stroke-linejoin="round" stroke-linecap="round" /><path d="M206 62h13l-13 15h13M228 38h17l-17 20h17" stroke="#3b4252" stroke-width="3.5" fill="none" stroke-linejoin="round" stroke-linecap="round" />
          }
        }
      } @else {
        <!-- Coureur de profil, vers la droite -->
        <g fill="none" stroke-linecap="round" stroke-linejoin="round">
          <path d="M146 122l-14 24-28 4M156 88l-22 6-10 18" stroke="#23262e" stroke-width="11" />
          <path d="M104 150l-4 9" [attr.stroke]="band()" stroke-width="10" />
          <path d="M158 88l-9 30" [attr.stroke]="band()" stroke-width="23" />
          <path d="M150 122l26 12-6 32M160 86l16 20 18-10" stroke="#0b0c0e" stroke-width="11" />
          <path d="M170 168h12" [attr.stroke]="band()" stroke-width="10" />
        </g>
        <circle cx="168" cy="60" r="13" fill="#0b0c0e" />
      }

      <!-- Accessoire, dessiné autour de (0, 0) -->
      <g [attr.transform]="gearAt()">
        @switch (card().gear) {
          @case ('crown') { <path d="M-24 4l-5-26 15 11L0-32l14 21 15-11-5 26z" fill="#ffc21f" stroke="#a86f00" stroke-width="2.5" stroke-linejoin="round" /><circle r="3.5" cy="-6" fill="#d6293e" /> }
          @case ('watch') { <path d="M0-24v7M-6-25H6" stroke="#23262e" stroke-width="6" stroke-linecap="round" /><circle r="18" fill="#fff" stroke="#23262e" stroke-width="5" /><path d="M0-10V0l7 5" stroke="#d6293e" stroke-width="3.5" fill="none" stroke-linecap="round" /> }
          @case ('bottle') { <path d="M-6-28H6v8H-6z" fill="#23262e" /><path d="M-12-14q0-7 7-7H5q7 0 7 7v34q0 5-5 5H-7q-5 0-5-5z" fill="#4fc3f0" stroke="#23262e" stroke-width="2.5" /><path d="M-12-2h24v12h-24z" fill="#fff" /> }
          @case ('compass') { <circle r="19" fill="#fff6dc" stroke="#a86f00" stroke-width="5" /><path d="M8-11L4 4-4-4z" fill="#d6293e" /><path d="M-8 11L4 4-4-4z" fill="#23262e" /> }
          @case ('lamp') { <circle r="11" fill="#2b2f3a" /><circle r="7" fill="#fffbe0" /> }
          @case ('bib') { <path d="M-26-16h52v34h-52z" fill="#fff" stroke="#23262e" stroke-width="2.5" /><path d="M-26-16h52v9h-52z" fill="#d6293e" /><path d="M-13 0v12M-4 0h9l-6 12M11 0h9v12h-9z" stroke="#23262e" stroke-width="3.5" fill="none" stroke-linejoin="round" /> }
          @case ('glasses') {
            @if (fun()) { <path [attr.d]="shades()" fill="#14161c" /> } @else { <path d="M0-4h16v5q-3 6-9 5-6 0-7-6z" fill="#ff7a1f" /> }
          }
        }
      </g>
    </svg>
  `,
  styles: `
    :host { display: block; overflow: hidden; }
    svg { display: block; width: 100%; height: 100%; }
  `,
})
export class CardArtComponent {
  readonly card = input.required<RunnerCard>();
  readonly fun = input(true);

  protected readonly type = computed(() => this.card().type);
  protected readonly face = computed(() => FACE[this.type()]);
  protected readonly hot = computed(() => this.card().sky === 'heat');
  /** Stade : débutant (jusqu'au niveau Vert), confirmé (Bleu, Violet), légende (Noir, Volt) */
  protected readonly stage = computed(() => (this.card().level <= 2 ? 0 : this.card().level <= 4 ? 1 : 2));
  protected readonly band = computed(() => (this.stage() === 0 ? '#ffffff' : '#c6f432'));
  protected readonly sky = computed(() => ({ day: DAY[this.type()], dawn: '#ffcdb0', night: '#191d3a' })[this.card().moment]);

  protected readonly gearAt = computed(() => {
    const f = this.face();
    const at = (x: number, y: number, k = 1) => `translate(${x} ${y}) scale(${k})`;
    switch (this.card().gear) {
      case 'crown': return this.fun() ? at(150, f.top) : at(167, 49, 0.55);
      case 'lamp': return this.fun() ? at(150, f.band) : at(179, 55, 0.6);
      case 'glasses': return this.fun() ? at(0, 0) : at(168, 58);
      case 'bib': return this.fun() ? at(150, 162) : at(153, 106, 0.5);
      case 'bottle': return at(232, 154);
      default: return this.fun() ? at(150, 160) : at(232, 158);
    }
  });

  /** Sourcils : `outer` au-dessus du bord de l'œil, `inner` côté nez (plus bas = en colère) */
  protected brows(outer: number, inner: number): string {
    const { l, r, y, eye } = this.face();
    const h = eye + 2;
    return `M${l - eye} ${y - h - outer}L${l + eye - 2} ${y - h - inner + 2}M${r + eye} ${y - h - outer}L${r - eye + 2} ${y - h - inner + 2}`;
  }

  protected lids(): string {
    const { l, r, y, eye } = this.face();
    const e = eye + 1;
    return [l, r].map((x) => `M${x - e} ${y + 1}a${e} ${e} 0 0 1 ${2 * e} 0z`).join('');
  }

  protected shades(): string {
    const { l, r, y, eye } = this.face();
    const e = Math.max(12, eye + 2);
    return `M${l - e - 8} ${y - 9}H${r + e + 8}v5H${l - e - 8}z` + [l, r].map((x) => `M${x - e} ${y - 9}h${2 * e}q0 ${e + 10}-${e} ${e + 10}t-${e}-${e + 10}z`).join('');
  }
}
