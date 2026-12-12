
    (function () {
      "use strict";

      /* ========================================================================
         1. サンプルカードデータ（24枚）
            各カード形式: { id, name, jobClass, rarity, hp, atk, def, spd, iconImage, origImage }
            ※属性は「炎・水・雷」の3種類のみ（風はなし）
            ※iconImage / origImage はCSSグラデーション文字列（外部URL不使用）。
              実プロジェクト組み込み時に画像URLを渡した場合は自動で<img>として描画します。
         ======================================================================== */
      const SAMPLE_CARDS = [];

      /* ========================================================================
         2. 属性判定・SVGエンブレム定義（炎・水・雷の3属性のみ）
            カードオブジェクトに element プロパティが無い場合でも、
            肩書き・名前・色味から炎/水/雷を自動判定するため組み込み時も安全です。
         ======================================================================== */
      const ELEMENT_META = {
        fire: {
          key: "fire",
          label: "炎",
          icon: "🔥",
          color: "#ff4d24",
          svg: `<svg viewBox="0 0 120 120" fill="none" xmlns="http://www.w3.org/2000/svg">
                  <path d="M62 12C68 32 88 42 90 66C92 86 78 104 60 108C40 104 28 88 30 68C32 52 44 42 46 28C52 36 56 42 56 48C60 36 58 24 62 12Z" fill="rgba(255,255,255,0.2)" stroke="#fff2d6" stroke-width="3.5" stroke-linejoin="round"/>
                  <path d="M60 44C66 56 75 64 74 77C73 88 67 96 60 98C51 96 45 88 46 77C47 68 54 62 56 54C58 58 60 61 60 44Z" fill="rgba(255,220,130,0.45)" stroke="#ffffff" stroke-width="2.5"/>
                </svg>`
        },
        water: {
          key: "water",
          label: "水",
          icon: "💧",
          color: "#19b5ff",
          svg: `<svg viewBox="0 0 120 120" fill="none" xmlns="http://www.w3.org/2000/svg">
                  <path d="M60 14C60 14 92 52 92 74C92 92 78 106 60 106C42 106 28 92 28 74C28 52 60 14 60 14Z" fill="rgba(255,255,255,0.2)" stroke="#d9f8ff" stroke-width="3.5" stroke-linejoin="round"/>
                  <path d="M44 74C44 84 51 92 61 92" stroke="#ffffff" stroke-width="4" stroke-linecap="round"/>
                  <circle cx="52" cy="60" r="5" fill="rgba(255,255,255,0.6)"/>
                </svg>`
        },
        thunder: {
          key: "thunder",
          label: "雷",
          icon: "⚡",
          color: "#ffd000",
          svg: `<svg viewBox="0 0 120 120" fill="none" xmlns="http://www.w3.org/2000/svg">
                  <path d="M69 12L30 64H57L47 108L90 54H62L69 12Z" fill="rgba(255,255,255,0.24)" stroke="#fffbd1" stroke-width="3.5" stroke-linejoin="round"/>
                  <path d="M63 26L42 58H62L55 90L79 59H59L63 26Z" fill="rgba(255,244,120,0.45)"/>
                </svg>`
        }
      };

      function detectElement(card) {
        if (card.element && ELEMENT_META[card.element]) {
          return ELEMENT_META[card.element];
        }
        const text = `${card.name || ""} ${card.jobClass || ""}`;
        if (/(氷|水|海|零|流|深|蒼|雫|シズク|アクア|リヴァイア|フロスト|セイレーン|シャーク|コールド|ミナモ)/.test(text)) {
          return ELEMENT_META.water;
        }
        if (/(雷|電|光|閃|帯|迅|ボルト|ライジン|エレクトラ|トール|スパーク|テスラ|ピカリ|ジンライ)/.test(text)) {
          return ELEMENT_META.thunder;
        }
        return ELEMENT_META.fire;
      }

      /* 画像指定がURL/パスか、CSSグラデーションかを判定して描画するヘルパー */
      function applyCardArtwork(containerEl, imageSource, elementMeta, isTile) {
        containerEl.innerHTML = "";
        containerEl.style.backgroundImage = "";

        const isGradientOrCss =
          typeof imageSource === "string" &&
          (imageSource.includes("gradient(") || imageSource.startsWith("#") || imageSource.startsWith("rgb"));

        if (imageSource && !isGradientOrCss) {
          // 実画像URL / パスの場合
          const img = document.createElement("img");
          img.src = imageSource;
          img.alt = "";
          img.onerror = function () {
            img.remove();
            containerEl.style.backgroundImage = `linear-gradient(135deg, ${elementMeta.color}, #0b1228)`;
          };
          containerEl.appendChild(img);
          return false; // プレースホルダー装飾不要
        }

        // CSSグラデーション（プレースホルダー）の場合
        containerEl.style.backgroundImage =
          imageSource || `linear-gradient(135deg, ${elementMeta.color}, #0b1228)`;

        if (isTile) {
          const wrap = document.createElement("div");
          wrap.className = "ec-tile-svg";
          wrap.innerHTML = elementMeta.svg;
          containerEl.appendChild(wrap);
        }
        return true; // プレースホルダー装飾あり
      }

      /* ========================================================================
         3. Web Audio API アーケード効果音シンセ（外部音源不使用）
         ======================================================================== */
      const ArcadeSFX = (function () {
        let ctx = null;
        let muted = false;

        function ensureCtx() {
          if (muted) return null;
          try {
            if (!ctx) {
              const AudioCtx = window.AudioContext || window.webkitAudioContext;
              if (AudioCtx) ctx = new AudioCtx();
            }
            if (ctx && ctx.state === "suspended") {
              ctx.resume();
            }
            return ctx;
          } catch (e) {
            return null;
          }
        }

        function tone(freq, endFreq, duration, type, volume, delay) {
          const ac = ensureCtx();
          if (!ac) return;
          const now = ac.currentTime + (delay || 0);
          const osc = ac.createOscillator();
          const gain = ac.createGain();
          osc.type = type || "square";
          osc.frequency.setValueAtTime(freq, now);
          if (endFreq !== freq) {
            osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);
          }
          gain.gain.setValueAtTime(volume || 0.08, now);
          gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
          osc.connect(gain);
          gain.connect(ac.destination);
          osc.start(now);
          osc.stop(now + duration);
        }

        return {
          isMuted: () => muted,
          toggleMute: () => {
            muted = !muted;
            if (!muted) tone(660, 880, 0.07, "triangle", 0.08, 0);
            return muted;
          },
          cursor: () => {
            tone(540, 860, 0.055, "square", 0.05, 0);
          },
          tab: () => {
            tone(420, 620, 0.06, "triangle", 0.07, 0);
          },
          deckAdd: () => {
            tone(523, 784, 0.07, "triangle", 0.08, 0);
            tone(784, 1046, 0.09, "triangle", 0.08, 0.055);
          },
          deckRemove: () => {
            tone(480, 260, 0.09, "triangle", 0.07, 0);
          },
          error: () => {
            tone(190, 140, 0.14, "sawtooth", 0.07, 0);
          },
          confirm: () => {
            tone(523.25, 523.25, 0.08, "sawtooth", 0.08, 0);
            tone(659.25, 659.25, 0.08, "sawtooth", 0.08, 0.07);
            tone(783.99, 783.99, 0.1, "sawtooth", 0.08, 0.14);
            tone(1046.5, 1174.6, 0.28, "square", 0.09, 0.21);
          }
        };
      })();

      /* ========================================================================
         4. アプリケーション状態とDOM参照
         ======================================================================== */
      const MAX_DECK_SIZE = 20;
      const STAT_CAPS = { hp: 9000, atk: 1100, def: 900, spd: 1000 };

      const state = {
        cards: [],
        selectedId: null,     // 現在プレビュー表示中のカードID
        inUseId: null,        // 「使用中」バッジが付く決定済みカードID
        deckIds: new Set(),   // ⭐デッキ入りカードID（最大20枚）
        activeTab: "all",     // "deck" | "all"
        editMode: false,      // 編成モードON/OFF
        onFighterConfirm: null
      };

      const el = {
        root: document.getElementById("ecRoot"),
        sfxToggle: document.getElementById("ecSfxToggle"),
        sfxIcon: document.getElementById("ecSfxIcon"),
        sfxLabel: document.getElementById("ecSfxLabel"),
        previewFrame: document.getElementById("ecPreviewFrame"),
        previewArt: document.getElementById("ecPreviewArt"),
        previewDecor: document.getElementById("ecPreviewDecor"),
        previewRarity: document.getElementById("ecPreviewRarity"),
        previewElement: document.getElementById("ecPreviewElement"),
        previewId: document.getElementById("ecPreviewId"),
        previewInUse: document.getElementById("ecPreviewInUse"),
        identityBox: document.getElementById("ecIdentityBox"),
        fighterJob: document.getElementById("ecFighterJob"),
        fighterName: document.getElementById("ecFighterName"),
        barHp: document.getElementById("ecBarHp"),
        barAtk: document.getElementById("ecBarAtk"),
        barDef: document.getElementById("ecBarDef"),
        barSpd: document.getElementById("ecBarSpd"),
        valHp: document.getElementById("ecValHp"),
        valAtk: document.getElementById("ecValAtk"),
        valDef: document.getElementById("ecValDef"),
        valSpd: document.getElementById("ecValSpd"),
        confirmBtn: document.getElementById("ecConfirmBtn"),
        tabDeck: document.getElementById("ecTabDeck"),
        tabAll: document.getElementById("ecTabAll"),
        deckCount: document.getElementById("ecDeckCount"),
        allCount: document.getElementById("ecAllCount"),
        editBtn: document.getElementById("ecEditBtn"),
        editLabel: document.getElementById("ecEditLabel"),
        editBanner: document.getElementById("ecEditBanner"),
        editStatus: document.getElementById("ecEditStatus"),
        gridScroll: document.getElementById("ecGridScroll"),
        cardGrid: document.getElementById("ecCardGrid"),
        toast: document.getElementById("ecToast"),
        flashLayer: document.getElementById("ecFlashLayer"),
        confirmOverlay: document.getElementById("ecConfirmOverlay"),
        overlayCard: document.getElementById("ecOverlayCard"),
        overlayJob: document.getElementById("ecOverlayJob"),
        overlayName: document.getElementById("ecOverlayName"),
        overlayStats: document.getElementById("ecOverlayStats"),
        overlayBackBtn: document.getElementById("ecOverlayBackBtn"),
        overlayStartBtn: document.getElementById("ecOverlayStartBtn")
      };

      let toastTimer = null;

      /* トースト通知表示（alert不使用） */
      function showToast(message, isWarn) {
        clearTimeout(toastTimer);
        el.toast.textContent = message;
        el.toast.classList.toggle("is-warn", Boolean(isWarn));
        el.toast.classList.add("is-show");
        toastTimer = setTimeout(() => {
          el.toast.classList.remove("is-show");
        }, 1800);
      }

      /* 現在選択中のカードオブジェクト取得 */
      function getSelectedCard() {
        return state.cards.find((c) => c.id === state.selectedId) || state.cards[0] || null;
      }

      /* ========================================================================
         5. プレビュー＆ステータスバー描画（アニメーション付き）
         ======================================================================== */
      function renderPreview(animate) {
        const card = getSelectedCard();
        if (!card) return;

        const elem = detectElement(card);

        // 属性アクセントカラーをルートCSS変数へ反映
        el.root.style.setProperty("--ec-active-accent", elem.color);

        // プレビューカード画像（origImage優先）
        const isPlaceholder = applyCardArtwork(el.previewArt, card.origImage || card.iconImage, elem, false);
        el.previewDecor.innerHTML = isPlaceholder
          ? `<div class="ec-art-emblem">${elem.svg}</div>`
          : "";

        // レアリティ表示
        const rarity = (card.rarity || "N").toUpperCase();
        el.previewRarity.textContent = rarity;
        el.previewRarity.className = `ec-rarity-badge ec-rarity-${rarity}`;

        // 属性バッジ表示
        const FUSION={'fire+water':'💨 蒸気','thunder+water':'🌀 嵐','fire+thunder':'⚛ プラズマ','fire+thunder+water':'🌈 混沌'};
        const uniq=card.elements?[...new Set(card.elements)].sort():[];
        el.previewElement.textContent = uniq.length>1
          ? (FUSION[uniq.join('+')]||uniq.join('/'))+'（'+card.elements.map(e2=>ELEMENT_META[e2]?ELEMENT_META[e2].icon:e2).join('')+'）'
          : `${elem.icon} ${elem.label}`;
        el.previewElement.className = `ec-elem-pill ec-elem-${elem.key}`;

        // ID & 使用中タグ
        const idx = state.cards.findIndex((c) => c.id === card.id);
        el.previewId.textContent = `#${String(idx + 1).padStart(3, "0")}`;
        el.previewInUse.classList.toggle("is-visible", card.id === state.inUseId);

        // 名前＆肩書き
        el.fighterJob.textContent = card.jobClass || "FIGHTER";
        el.fighterName.textContent = card.name || "UNKNOWN";

        // 数値表示
        el.valHp.textContent = card.hp;
        el.valAtk.textContent = card.atk;
        el.valDef.textContent = card.def;
        el.valSpd.textContent = card.spd;

        // ステータスバーの伸長アニメーション
        const hpPct = Math.min(100, Math.round((card.hp / STAT_CAPS.hp) * 100));
        const atkPct = Math.min(100, Math.round((card.atk / STAT_CAPS.atk) * 100));
        const defPct = Math.min(100, Math.round((card.def / STAT_CAPS.def) * 100));
        const spdPct = Math.min(100, Math.round((card.spd / STAT_CAPS.spd) * 100));

        if (animate) {
          // 一度0%にリセットしてから次フレームで目標幅へ伸ばす
          [el.barHp, el.barAtk, el.barDef, el.barSpd].forEach((bar) => {
            bar.style.transition = "none";
            bar.style.width = "0%";
          });

          // プレビューカードとテキストのスライドイン再発火
          el.previewFrame.classList.remove("ec-anim-slide");
          el.identityBox.classList.remove("ec-anim-text");
          void el.previewFrame.offsetWidth; // リフロー強制
          el.previewFrame.classList.add("ec-anim-slide");
          el.identityBox.classList.add("ec-anim-text");

          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              el.barHp.style.transition = "";
              el.barAtk.style.transition = "";
              el.barDef.style.transition = "";
              el.barSpd.style.transition = "";
              el.barHp.style.width = hpPct + "%";
              el.barAtk.style.width = atkPct + "%";
              el.barDef.style.width = defPct + "%";
              el.barSpd.style.width = spdPct + "%";
            });
          });
        } else {
          el.barHp.style.width = hpPct + "%";
          el.barAtk.style.width = atkPct + "%";
          el.barDef.style.width = defPct + "%";
          el.barSpd.style.width = spdPct + "%";
        }
      }

      /* ========================================================================
         6. タブ・編成状態・カードグリッド描画
         ======================================================================== */
      function renderToolbar() {
        const count = state.deckIds.size;
        el.deckCount.textContent = `${count}/${MAX_DECK_SIZE}`;
        el.allCount.textContent = `${state.cards.length}`;
        el.editStatus.textContent = `${count} / ${MAX_DECK_SIZE}`;

        el.tabDeck.classList.toggle("is-active", state.activeTab === "deck");
        el.tabDeck.setAttribute("aria-selected", String(state.activeTab === "deck"));

        el.tabAll.classList.toggle("is-active", state.activeTab === "all");
        el.tabAll.setAttribute("aria-selected", String(state.activeTab === "all"));

        el.editBtn.classList.toggle("is-editing", state.editMode);
        el.editBtn.setAttribute("aria-pressed", String(state.editMode));
        el.editLabel.textContent = state.editMode ? "編成完了" : "編成";
        el.editBanner.classList.toggle("is-visible", state.editMode);
        el.root.classList.toggle("is-edit-mode", state.editMode);
      }

      function renderGrid() {
        const list =
          state.activeTab === "deck"
            ? state.cards.filter((card) => state.deckIds.has(card.id))
            : state.cards;

        el.cardGrid.innerHTML = "";

        if (list.length === 0) {
          const empty = document.createElement("div");
          empty.className = "ec-empty-state";
          empty.textContent = "デッキにカードがありません。「全部」タブから「編成」で追加してください。";
          el.cardGrid.appendChild(empty);
          return;
        }

        const fragment = document.createDocumentFragment();

        list.forEach((card) => {
          const elem = detectElement(card);
          const rarity = (card.rarity || "N").toUpperCase();
          const isSelected = card.id === state.selectedId;
          const isInDeck = state.deckIds.has(card.id);
          const isInUse = card.id === state.inUseId;

          const tile = document.createElement("div");
          tile.className = "ec-tile";
          tile.setAttribute("role", "button");
          tile.setAttribute("tabindex", "0");
          tile.setAttribute("aria-label", `${card.name} レアリティ${rarity}`);
          tile.dataset.cardId = card.id;
          tile.style.setProperty("--ec-tile-elem", elem.color);

          if (isSelected) tile.classList.add("is-selected");
          if (isInDeck) tile.classList.add("is-in-deck");
          if (isInUse) tile.classList.add("is-in-use");

          const inner = document.createElement("div");
          inner.className = "ec-tile-inner";

          // アイコン画像（CSSグラデーション or 実画像）
          const art = document.createElement("div");
          art.className = "ec-tile-art";
          applyCardArtwork(art, card.iconImage || card.origImage, elem, true);

          // 上部バッジ（レアリティ・⭐デッキ入り）
          const top = document.createElement("div");
          top.className = "ec-tile-top";
          top.innerHTML = `
            <span class="ec-tile-rarity ec-rarity-${rarity}">${rarity}</span>
            <span class="ec-tile-star" title="デッキ編成中">⭐</span>
          `;

          // 使用中バッジ
          const inUseBadge = document.createElement("span");
          inUseBadge.className = "ec-tile-inuse";
          inUseBadge.textContent = "使用中";

          // 名前ラベル
          const nameBar = document.createElement("div");
          nameBar.className = "ec-tile-name";
          nameBar.textContent = card.name;

          inner.appendChild(art);
          inner.appendChild(top);
          inner.appendChild(inUseBadge);
          inner.appendChild(nameBar);
          tile.appendChild(inner);

          // タップ／クリック・キーボード操作
          tile.addEventListener("click", () => handleCardTap(card.id));
          tile.addEventListener("keydown", (ev) => {
            if (ev.key === "Enter" || ev.key === " ") {
              ev.preventDefault();
              handleCardTap(card.id);
            }
          });

          fragment.appendChild(tile);
        });

        el.cardGrid.appendChild(fragment);
      }

      /* グリッド内の選択・デッキ状態クラスだけ高速更新（スクロール位置維持） */
      function syncGridClasses() {
        const tiles = el.cardGrid.querySelectorAll(".ec-tile");
        tiles.forEach((tile) => {
          const id = tile.dataset.cardId;
          tile.classList.toggle("is-selected", id === state.selectedId);
          tile.classList.toggle("is-in-deck", state.deckIds.has(id));
          tile.classList.toggle("is-in-use", id === state.inUseId);
        });
      }

      /* ========================================================================
         7. インタラクション処理
         ======================================================================== */
      function handleCardTap(cardId) {
        const changedSelection = state.selectedId !== cardId;
        state.selectedId = cardId;

        if (state.editMode) {
          // 編成モード：デッキ入り／外しをトグル
          const card = state.cards.find((c) => c.id === cardId);
          if (state.deckIds.has(cardId)) {
            state.deckIds.delete(cardId);
            ArcadeSFX.deckRemove();
            showToast(`「${card.name}」をデッキから外しました（${state.deckIds.size}/${MAX_DECK_SIZE}）`, false);
          } else {
            if (state.deckIds.size >= MAX_DECK_SIZE) {
              ArcadeSFX.error();
              showToast(`デッキは最大${MAX_DECK_SIZE}枚までです！`, true);
              renderPreview(changedSelection);
              syncGridClasses();
              return;
            }
            state.deckIds.add(cardId);
            ArcadeSFX.deckAdd();
            showToast(`⭐「${card.name}」をデッキに追加（${state.deckIds.size}/${MAX_DECK_SIZE}）`, false);
          }

          if (typeof state.onDeckChange === "function") { try { state.onDeckChange(Array.from(state.deckIds)); } catch(e) {} }
          renderToolbar();
          if (state.activeTab === "deck") {
            renderGrid();
          } else {
            syncGridClasses();
          }
          renderPreview(changedSelection);
          return;
        }

        // 通常モード：選択ファイター切り替え
        ArcadeSFX.cursor();
        renderPreview(true);
        syncGridClasses();
      }

      /* 決定ボタン「▶ このファイターで戦う」のカットイン演出 */
      function triggerFighterConfirm() {
        const card = getSelectedCard();
        if (!card) return;

        // 使用中バッジを更新
        state.inUseId = card.id;
        syncGridClasses();
        el.previewInUse.classList.add("is-visible");

        // 効果音＆画面フラッシュ
        ArcadeSFX.confirm();
        el.flashLayer.classList.remove("is-flashing");
        void el.flashLayer.offsetWidth;
        el.flashLayer.classList.add("is-flashing");

        // オーバーレイに選択ファイターの拡大カードを複製描画
        const elem = detectElement(card);
        const rarity = (card.rarity || "N").toUpperCase();
        el.overlayCard.innerHTML = "";
        const cardInner = document.createElement("div");
        cardInner.className = "ec-card-inner";
        const art = document.createElement("div");
        art.className = "ec-card-art";
        const isPlaceholder = applyCardArtwork(art, card.origImage || card.iconImage, elem, false);

        cardInner.appendChild(art);
        if (isPlaceholder) {
          const decor = document.createElement("div");
          decor.className = "ec-art-decor";
          decor.innerHTML = `<div class="ec-art-emblem">${elem.svg}</div>`;
          cardInner.appendChild(decor);
        }

        const topBar = document.createElement("div");
        topBar.className = "ec-card-top-bar";
        topBar.innerHTML = `
          <span class="ec-rarity-badge ec-rarity-${rarity}">${rarity}</span>
          <span class="ec-elem-pill ec-elem-${elem.key}">${elem.icon} ${elem.label}</span>
        `;
        cardInner.appendChild(topBar);
        el.overlayCard.appendChild(cardInner);

        el.overlayJob.textContent = card.jobClass || "FIGHTER";
        el.overlayName.textContent = card.name;
        el.overlayStats.textContent = `HP ${card.hp} / ATK ${card.atk} / DEF ${card.def} / SPD ${card.spd}`;

        el.confirmOverlay.classList.add("is-open");

        // 組み込み先コールバックが設定されていれば発火
        if (typeof state.onFighterConfirm === "function") {
          try {
            state.onFighterConfirm(card, Array.from(state.deckIds));
          } catch (err) {
            console.error("onFighterConfirm callback error:", err);
          }
        }
      }

      /* イベントバインド */
      function bindEvents() {
        el.tabDeck.addEventListener("click", () => {
          if (state.activeTab === "deck") return;
          ArcadeSFX.tab();
          state.activeTab = "deck";
          renderToolbar();
          renderGrid();
          el.gridScroll.scrollTop = 0;
        });

        el.tabAll.addEventListener("click", () => {
          if (state.activeTab === "all") return;
          ArcadeSFX.tab();
          state.activeTab = "all";
          renderToolbar();
          renderGrid();
          el.gridScroll.scrollTop = 0;
        });

        el.editBtn.addEventListener("click", () => {
          state.editMode = !state.editMode;
          ArcadeSFX.tab();
          renderToolbar();
          if (state.editMode) {
            showToast("編成モードON：カードをタップして出し入れ", false);
          } else {
            showToast(`デッキ編成を保存しました（${state.deckIds.size}/${MAX_DECK_SIZE}枚）`, false);
          }
        });

        el.confirmBtn.addEventListener("click", triggerFighterConfirm);

        el.overlayBackBtn.addEventListener("click", () => {
          ArcadeSFX.tab();
          el.confirmOverlay.classList.remove("is-open");
        });

        el.overlayStartBtn.addEventListener("click", () => {
          const card = getSelectedCard();
          ArcadeSFX.confirm();
          el.confirmOverlay.classList.remove("is-open");
          if (typeof state.onStart === "function") { try { state.onStart(card); } catch(e) {} }
        });

        el.sfxToggle.addEventListener("click", () => {
          const isMuted = ArcadeSFX.toggleMute();
          el.sfxToggle.classList.toggle("is-muted", isMuted);
          el.sfxIcon.textContent = isMuted ? "🔇" : "🔊";
          el.sfxLabel.textContent = isMuted ? "SFX OFF" : "SFX ON";
        });
      }

      /* ========================================================================
         8. 初期化＆外部組み込み用インターフェース
            後から既存ゲームへ組み込む際は window.ElementalClashSelect.init(...) を呼べます。
         ======================================================================== */
      function initCharacterSelect(options) {
        const opts = options || {};
        state.cards = Array.isArray(opts.cards) && opts.cards.length > 0 ? opts.cards : SAMPLE_CARDS;
        state.onFighterConfirm = typeof opts.onConfirm === "function" ? opts.onConfirm : null;
        state.onDeckChange = typeof opts.onDeckChange === "function" ? opts.onDeckChange : null;
        state.onStart = typeof opts.onStart === "function" ? opts.onStart : null;
        state.activeTab = opts.initialTab === "all" ? "all" : "deck";
        state.editMode = false;

        // 初期デッキ（指定がなければ先頭10枚をサンプルとしてデッキ入り）
        const initialDeck = Array.isArray(opts.initialDeckIds)
          ? opts.initialDeckIds.slice(0, MAX_DECK_SIZE)
          : state.cards.slice(0, 10).map((c) => c.id);
        state.deckIds = new Set(initialDeck);

        // 初期選択＆初期「使用中」ファイター
        state.selectedId = opts.initialSelectedId || state.cards[0].id;
        state.inUseId = opts.initialInUseId || state.cards[0].id;

        renderToolbar();
        renderGrid();
        renderPreview(true);
      }

      // 組み込み用グローバルAPI公開
      window.ElementalClashSelect = {
        init: initCharacterSelect,
        getSelectedCard: getSelectedCard,
        getDeckIds: () => Array.from(state.deckIds)
      };

      // 起動
      bindEvents();
    })();
  