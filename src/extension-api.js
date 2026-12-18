/*

    extension-api.js

    general-purpose extension seams, multi-language adapter registry,
    accessibility focus handoff, and side-by-side viewport dock for Snap!

    written by the snap-a11y contributors

    Copyright (C) 2026 by Jens Mönig and the snap-a11y contributors

    This file is part of Snap!.

    Snap! is free software: you can redistribute it and/or modify
    it under the terms of the GNU Affero General Public License as
    published by the Free Software Foundation, either version 3 of
    the License, or (at your option) any later version.

    This program is distributed in the hope that it will be useful,
    but WITHOUT ANY WARRANTY; without even the implied warranty of
    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
    GNU Affero General Public License for more details.

    You should have received a copy of the GNU Affero General Public License
    along with this program.  If not, see <http://www.gnu.org/licenses/>.

    prerequisites:
    --------------
    needs morphic.js, accessibility.js, gui.js, scenes.js, store.js,
    extensions.js and api.js

*/

/*global modules, SnapExtensions, WorldMorph, IDE_Morph, Scene, SnapSerializer,
Point, List, XML_Element, ZOOM, window, document, isString*/

/*jshint esversion: 11*/

modules.extensionApi = '2026-December-18';

(function () {
    'use strict';

    if (typeof SnapExtensions === 'undefined') {
        return;
    }

    // 1. SnapExtensions.events - structured lifecycle event bus //////////////

    const listeners = new Map();

    const events = {
        on(eventName, handler) {
            if (!isString(eventName) || typeof handler !== 'function') {
                return () => {};
            }
            if (!listeners.has(eventName)) {
                listeners.set(eventName, new Set());
            }
            listeners.get(eventName).add(handler);
            return () => this.off(eventName, handler);
        },

        once(eventName, handler) {
            const off = this.on(eventName, payload => {
                off();
                handler(payload);
            });
            return off;
        },

        off(eventName, handler) {
            const set = listeners.get(eventName);
            if (set) {
                set.delete(handler);
            }
        },

        emit(eventName, payload) {
            const set = listeners.get(eventName);
            if (!set || !set.size) {
                return payload;
            }
            Array.from(set).forEach(fn => {
                try {
                    fn(payload);
                } catch (err) {
                    if (typeof console !== 'undefined' && console.error) {
                        console.error(
                            '[SnapExtensions.events] Error in ' + eventName + ':',
                            err
                        );
                    }
                }
            });
            return payload;
        }
    };

    SnapExtensions.events = events;
    SnapExtensions.on = events.on.bind(events);
    SnapExtensions.off = events.off.bind(events);
    SnapExtensions.emit = events.emit.bind(events);

    // 2. SnapExtensions.languages - multi-language adapter registry //////////
    /*
        Supports Python today and client-side / WASM languages in the future
        (JavaScript, Ruby via ruby.wasm, Lua via wasmoon/fengari, Pyret, etc.).

        Adapter shape:
        {
            id: 'python',
            name: 'Python',
            fileExtensions: ['.py'],
            monacoLanguage: 'python',
            blocksToCode(sprite, ide, options) -> { code, sourceMap, warnings },
            codeToBlocks(code, sprite, ide, options) -> { ok, diagnostics },
            runtime: {
                init(options),
                isReady(),
                run(code, context),
                evalInteractive(source, context),
                reset(),
                syncFiles(filesMap)
            }
        }
    */

    const languageMap = new Map();

    SnapExtensions.languages = {
        register(adapter) {
            if (!adapter || !isString(adapter.id) || !adapter.id.trim()) {
                throw new Error('Language adapter requires a non-empty string id');
            }
            const id = adapter.id.trim().toLowerCase();
            const normalized = Object.assign(
                {
                    name: adapter.id,
                    fileExtensions: [],
                    monacoLanguage: id
                },
                adapter,
                { id }
            );
            languageMap.set(id, normalized);
            events.emit('languageRegistered', { language: normalized });
            return normalized;
        },

        unregister(id) {
            if (!isString(id)) {
                return false;
            }
            return languageMap.delete(id.trim().toLowerCase());
        },

        get(id) {
            if (!isString(id)) {
                return null;
            }
            return languageMap.get(id.trim().toLowerCase()) || null;
        },

        list() {
            return Array.from(languageMap.values());
        },

        findForFile(filename) {
            if (!isString(filename)) {
                return null;
            }
            const lower = filename.toLowerCase();
            for (const lang of languageMap.values()) {
                if ((lang.fileExtensions || []).some(ext =>
                    lower.endsWith(ext.toLowerCase())
                )) {
                    return lang;
                }
            }
            return null;
        }
    };

    SnapExtensions.registerLanguage =
        SnapExtensions.languages.register.bind(SnapExtensions.languages);

    // 3. SnapExtensions.domRoots - external DOM & a11y focus cooperation /////

    const domRootSet = new Set();

    SnapExtensions.domRoots = {
        register(el) {
            if (el && el.nodeType === 1) {
                domRootSet.add(el);
            }
            return el;
        },

        unregister(el) {
            domRootSet.delete(el);
        },

        contains(node) {
            if (!node) {
                return false;
            }
            for (const root of domRootSet) {
                if (root === node || (root.contains && root.contains(node))) {
                    return true;
                }
            }
            return false;
        }
    };

    // Cooperate with accessibility.js so native DOM focus inside registered
    // external extension panes (e.g. Monaco Editor, file tabs, REPL, splitter)
    // operates naturally without Morphic capturing Tab / Enter / Space, while
    // preserving seamless Tab / Shift+Tab traversal back into Snap!.
    if (typeof WorldMorph !== 'undefined' &&
            WorldMorph.prototype.handleA11yKeydown) {
        const origHandleA11yKeydown = WorldMorph.prototype.handleA11yKeydown,
            origHandleA11yBlur = WorldMorph.prototype.handleA11yBlur;

        WorldMorph.prototype.isExternalExtensionFocus = function (eventTarget) {
            const active = document.activeElement;
            return SnapExtensions.domRoots.contains(eventTarget) ||
                SnapExtensions.domRoots.contains(active);
        };

        WorldMorph.prototype.handleA11yKeydown = function (event) {
            // In code-only mode Snap!'s canvas UI is hidden off-screen
            if (this._extA11ySuspended) {
                return;
            }
            // When focus is inside a docked DOM extension pane and no Snap!
            // popup menu is active, let the browser and the DOM pane handle
            // all keyboard navigation natively.
            if (!this.activeMenu &&
                    this.isExternalExtensionFocus(event && event.target)) {
                this.lastInputWasKeyboard = true;
                return;
            }
            return origHandleA11yKeydown.call(this, event);
        };

        if (origHandleA11yBlur) {
            WorldMorph.prototype.handleA11yBlur = function (
                morph,
                relatedTarget
            ) {
                const movedToExtDom =
                    SnapExtensions.domRoots.contains(relatedTarget);
                origHandleA11yBlur.call(this, morph, relatedTarget);
                // Keep the last focused Snap! morph tabbable (tabIndex = 0)
                // when Tab exits Snap! into the docked DOM pane, so Shift+Tab
                // from the docked pane's first control lands right back in Snap!
                if (movedToExtDom && morph && morph.a11yElement) {
                    morph.a11yElement.tabIndex = 0;
                }
            };
        }
    }

    // 4. SnapExtensions.dock - non-intrusive viewport & splitter manager /////
    /*
        Modes:
          'snap'  - Default 100% Snap! canvas; dock DOM is hidden.
          'split' - Side-by-side: Snap! canvas on left, accessible splitter +
                    extension DOM workspace on right.
          'code'  - Code-only: extension DOM workspace fills 100% viewport;
                    Snap! world stays alive off-screen at 960x720 so stage /
                    turtle rendering, sprites, and broadcasts keep working.
    */

    const dockState = {
        mode: 'snap',
        splitRatio: 0.48, // share of viewport width owned by the code dock
        minRatio: 0.25,
        maxRatio: 0.75,
        splitterWidth: 6,
        container: null,
        splitter: null,
        contentHost: null,
        ide: null,
        dragging: false,
        savedKeyboardAriaHidden: null,
        savedKeyboardTabIndex: null
    };

    function clampRatio(ratio) {
        if (typeof ratio !== 'number' || isNaN(ratio)) {
            return 0.48;
        }
        return Math.min(dockState.maxRatio, Math.max(dockState.minRatio, ratio));
    }

    function ensureDockDOM() {
        if (dockState.container && document.body.contains(dockState.container)) {
            return dockState.container;
        }

        const container = document.createElement('section');
        container.id = 'snap-ext-dock';
        container.className = 'snap-ext-dock';
        container.setAttribute('aria-label', 'Python Development Environment');
        container.hidden = true;
        Object.assign(container.style, {
            position: 'fixed',
            top: '0',
            right: '0',
            bottom: '0',
            height: '100vh',
            display: 'none',
            flexDirection: 'row',
            boxSizing: 'border-box',
            zIndex: '20',
            backgroundColor: '#1e1e1e',
            color: '#f3f3f3'
        });

        const splitter = document.createElement('div');
        splitter.id = 'snap-ext-splitter';
        splitter.className = 'snap-ext-splitter';
        splitter.setAttribute('role', 'separator');
        splitter.setAttribute('aria-orientation', 'vertical');
        splitter.setAttribute(
            'aria-label',
            'Resize Snap! and Python editor panes'
        );
        splitter.setAttribute('tabindex', '0');
        splitter.setAttribute(
            'aria-valuemin',
            String(Math.round(dockState.minRatio * 100))
        );
        splitter.setAttribute(
            'aria-valuemax',
            String(Math.round(dockState.maxRatio * 100))
        );
        splitter.setAttribute(
            'aria-valuenow',
            String(Math.round(dockState.splitRatio * 100))
        );
        Object.assign(splitter.style, {
            width: dockState.splitterWidth + 'px',
            flex: '0 0 ' + dockState.splitterWidth + 'px',
            cursor: 'col-resize',
            backgroundColor: '#3c3c3c',
            borderLeft: '1px solid #2b2b2b',
            borderRight: '1px solid #2b2b2b',
            boxSizing: 'border-box',
            touchAction: 'none'
        });

        const contentHost = document.createElement('div');
        contentHost.id = 'snap-ext-dock-host';
        contentHost.className = 'snap-ext-dock-host';
        Object.assign(contentHost.style, {
            flex: '1 1 auto',
            minWidth: '0',
            height: '100%',
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden'
        });

        // Keyboard splitter interaction (WAI-ARIA Window Splitter pattern)
        splitter.addEventListener('keydown', event => {
            const step = event.shiftKey ? 0.08 : 0.03;
            let nextRatio = null;
            if (event.key === 'ArrowLeft') {
                // Moving splitter left expands the right-hand code dock
                nextRatio = dockState.splitRatio + step;
            } else if (event.key === 'ArrowRight') {
                // Moving splitter right shrinks the right-hand code dock
                nextRatio = dockState.splitRatio - step;
            } else if (event.key === 'Home') {
                nextRatio = dockState.maxRatio;
            } else if (event.key === 'End') {
                nextRatio = dockState.minRatio;
            }
            if (nextRatio !== null) {
                event.preventDefault();
                SnapExtensions.dock.setSplitRatio(nextRatio);
            }
        });

        // Pointer drag interaction
        splitter.addEventListener('pointerdown', event => {
            if (dockState.mode !== 'split') {
                return;
            }
            dockState.dragging = true;
            if (splitter.setPointerCapture) {
                try {
                    splitter.setPointerCapture(event.pointerId);
                } catch (err) {
                    // synthetic events may not carry an active pointerId
                }
            }
            event.preventDefault();
        });

        window.addEventListener('pointermove', event => {
            if (!dockState.dragging || dockState.mode !== 'split') {
                return;
            }
            const vw = Math.max(window.innerWidth || 1, 320);
            const ratio = (vw - event.clientX) / vw;
            SnapExtensions.dock.setSplitRatio(ratio);
        });

        window.addEventListener('pointerup', () => {
            dockState.dragging = false;
        });

        container.appendChild(splitter);
        container.appendChild(contentHost);
        document.body.appendChild(container);
        SnapExtensions.domRoots.register(container);

        dockState.container = container;
        dockState.splitter = splitter;
        dockState.contentHost = contentHost;
        return container;
    }

    function activeWorld(ide) {
        if (ide && typeof ide.world === 'function') {
            const w = ide.world();
            if (w) {
                return w;
            }
        }
        return typeof window.world !== 'undefined' ? window.world : null;
    }

    function syncA11ySuspension(world, suspended) {
        if (!world) {
            return;
        }
        world._extA11ySuspended = Boolean(suspended);
        if (world.a11yRoot) {
            if (suspended) {
                world.a11yRoot.setAttribute('aria-hidden', 'true');
                world.a11yRoot.style.display = 'none';
            } else {
                world.a11yRoot.removeAttribute('aria-hidden');
                world.a11yRoot.style.display = '';
            }
        }
        if (world.keyboardHandler) {
            if (suspended) {
                if (dockState.savedKeyboardAriaHidden === null) {
                    dockState.savedKeyboardAriaHidden =
                        world.keyboardHandler.getAttribute('aria-hidden');
                    dockState.savedKeyboardTabIndex =
                        world.keyboardHandler.getAttribute('tabindex');
                }
                world.keyboardHandler.setAttribute('aria-hidden', 'true');
                world.keyboardHandler.tabIndex = -1;
            } else {
                if (dockState.savedKeyboardAriaHidden === null) {
                    world.keyboardHandler.removeAttribute('aria-hidden');
                } else {
                    world.keyboardHandler.setAttribute(
                        'aria-hidden',
                        dockState.savedKeyboardAriaHidden
                    );
                }
                if (dockState.savedKeyboardTabIndex !== null) {
                    world.keyboardHandler.setAttribute(
                        'tabindex',
                        dockState.savedKeyboardTabIndex
                    );
                } else {
                    world.keyboardHandler.removeAttribute('tabindex');
                }
                dockState.savedKeyboardAriaHidden = null;
                dockState.savedKeyboardTabIndex = null;
            }
        }
    }

    SnapExtensions.dock = {
        getMode() {
            return dockState.mode;
        },

        getSplitRatio() {
            return dockState.splitRatio;
        },

        getContainer() {
            ensureDockDOM();
            return dockState.container;
        },

        getHost() {
            ensureDockDOM();
            return dockState.contentHost;
        },

        getSplitter() {
            ensureDockDOM();
            return dockState.splitter;
        },

        setLabel(label) {
            ensureDockDOM();
            if (isString(label) && label.trim()) {
                dockState.container.setAttribute('aria-label', label.trim());
            }
        },

        bindIDE(ide) {
            if (ide) {
                dockState.ide = ide;
            }
        },

        setSplitRatio(ratio) {
            dockState.splitRatio = clampRatio(ratio);
            if (dockState.splitter) {
                dockState.splitter.setAttribute(
                    'aria-valuenow',
                    String(Math.round(dockState.splitRatio * 100))
                );
            }
            this.refreshLayout();
            events.emit('dockResize', {
                mode: dockState.mode,
                splitRatio: dockState.splitRatio
            });
        },

        setMode(mode, ide, options) {
            const validModes = ['snap', 'split', 'code'];
            const nextMode = validModes.includes(mode) ? mode : 'snap';
            const prevMode = dockState.mode;
            if (ide) {
                dockState.ide = ide;
            }
            ensureDockDOM();
            dockState.mode = nextMode;
            this.refreshLayout();
            events.emit('dockModeChanged', {
                ide: dockState.ide,
                mode: nextMode,
                previousMode: prevMode,
                options: options || {}
            });
            return nextMode;
        },

        refreshLayout() {
            const world = activeWorld(dockState.ide);
            if (dockState.mode === 'snap' && !dockState.container) {
                if (world) {
                    world.fillPage();
                }
                return;
            }

            ensureDockDOM();
            const container = dockState.container,
                splitter = dockState.splitter,
                vw = Math.max(window.innerWidth || 1024, 320),
                vh = Math.max(window.innerHeight || 720, 240);

            if (dockState.mode === 'snap') {
                container.hidden = true;
                container.style.display = 'none';
                syncA11ySuspension(world, false);
                if (world) {
                    world.worldCanvas.tabIndex = 0;
                    world.worldCanvas.style.visibility = '';
                    world.worldCanvas.style.pointerEvents = '';
                    world.fillPage();
                    if (world.updateAccessibilityRoot) {
                        world.updateAccessibilityRoot();
                    }
                }
                return;
            }

            if (dockState.mode === 'split') {
                const dockWidth = Math.max(
                    260,
                    Math.round(vw * dockState.splitRatio)
                );
                container.hidden = false;
                container.style.display = 'flex';
                container.style.left = (vw - dockWidth) + 'px';
                container.style.width = dockWidth + 'px';
                container.style.height = vh + 'px';
                splitter.hidden = false;
                splitter.style.display = 'block';
                syncA11ySuspension(world, false);
                if (world) {
                    world.worldCanvas.tabIndex = -1;
                    world.worldCanvas.style.visibility = '';
                    world.worldCanvas.style.pointerEvents = '';
                    world.fillPage();
                    if (world.updateAccessibilityRoot) {
                        world.updateAccessibilityRoot();
                    }
                }
                return;
            }

            // dockState.mode === 'code'
            container.hidden = false;
            container.style.display = 'flex';
            container.style.left = '0px';
            container.style.width = vw + 'px';
            container.style.height = vh + 'px';
            splitter.hidden = true;
            splitter.style.display = 'none';
            syncA11ySuspension(world, true);
            if (world) {
                world.worldCanvas.tabIndex = -1;
                world.fillPage();
            }
        }
    };

    // Wrap WorldMorph.prototype.fillPage so Snap! lays out cleanly into its
    // docked share of the viewport in 'split' mode and off-screen in 'code'.
    if (typeof WorldMorph !== 'undefined' && WorldMorph.prototype.fillPage) {
        const origFillPage = WorldMorph.prototype.fillPage;

        WorldMorph.prototype.fillPage = function () {
            const mode = dockState.mode;
            if (mode === 'snap' || !this.useFillPage) {
                return origFillPage.call(this);
            }

            let clientHeight = window.innerHeight,
                clientWidth = window.innerWidth;
            if (document.documentElement.scrollTop) {
                clientHeight = document.documentElement.clientHeight;
            }
            if (document.documentElement.scrollLeft) {
                clientWidth = document.documentElement.clientWidth;
            }

            const zoomFactor = (typeof ZOOM === 'number' && ZOOM > 0) ? ZOOM : 1;

            if (mode === 'split') {
                const dockWidth = Math.max(
                    260,
                    Math.round(clientWidth * dockState.splitRatio)
                );
                const snapWidth = Math.max(260, clientWidth - dockWidth);

                this.worldCanvas.style.position = 'absolute';
                this.worldCanvas.style.left = '0px';
                this.worldCanvas.style.top = '0px';
                this.worldCanvas.style.right = 'auto';
                this.worldCanvas.style.width = snapWidth + 'px';
                this.worldCanvas.style.height = clientHeight + 'px';

                if (this.worldCanvas.width !== snapWidth) {
                    this.worldCanvas.width = snapWidth;
                }
                if (this.worldCanvas.height !== clientHeight) {
                    this.worldCanvas.height = clientHeight;
                }
                this.setExtent(
                    new Point(snapWidth, clientHeight).divideBy(zoomFactor)
                );
                this.children.forEach(child => {
                    if (child.reactToWorldResize) {
                        child.reactToWorldResize(this.bounds);
                    }
                });
                if (this.updateAccessibilityRoot) {
                    this.updateAccessibilityRoot();
                }
                return;
            }

            // mode === 'code': keep Snap! world alive off-screen at 960x720
            // so stage / pen / turtle rendering continues uninterrupted
            const offWidth = 960,
                offHeight = 720;
            this.worldCanvas.style.position = 'fixed';
            this.worldCanvas.style.left = '-10000px';
            this.worldCanvas.style.top = '0px';
            this.worldCanvas.style.right = 'auto';
            this.worldCanvas.style.width = offWidth + 'px';
            this.worldCanvas.style.height = offHeight + 'px';
            this.worldCanvas.style.visibility = 'hidden';
            this.worldCanvas.style.pointerEvents = 'none';

            if (this.worldCanvas.width !== offWidth) {
                this.worldCanvas.width = offWidth;
            }
            if (this.worldCanvas.height !== offHeight) {
                this.worldCanvas.height = offHeight;
            }
            this.setExtent(new Point(offWidth, offHeight).divideBy(zoomFactor));
            this.children.forEach(child => {
                if (child.reactToWorldResize) {
                    child.reactToWorldResize(this.bounds);
                }
            });
        };
    }

    window.addEventListener('resize', () => {
        if (dockState.mode !== 'snap') {
            SnapExtensions.dock.refreshLayout();
        }
    });

    // 5. IDE_Morph, Scene & SnapSerializer lifecycle hooks ///////////////////

    if (typeof IDE_Morph !== 'undefined') {
        const origOpenIn = IDE_Morph.prototype.openIn,
            origOpenProject = IDE_Morph.prototype.openProject,
            origNewProject = IDE_Morph.prototype.newProject,
            origRefreshIDE = IDE_Morph.prototype.refreshIDE,
            origSelectSprite = IDE_Morph.prototype.selectSprite,
            origRecordUnsaved = IDE_Morph.prototype.recordUnsavedChanges,
            origFixLayout = IDE_Morph.prototype.fixLayout,
            origDroppedText = IDE_Morph.prototype.droppedText,
            origProjectSettingsMenu = IDE_Morph.prototype.projectSettingsMenu;

        IDE_Morph.prototype.openIn = function (world) {
            const res = origOpenIn.apply(this, arguments);
            SnapExtensions.dock.bindIDE(this);
            events.emit('ideReady', { ide: this, world });
            return res;
        };

        IDE_Morph.prototype.openProject = function (project, purge) {
            const res = origOpenProject.apply(this, arguments);
            SnapExtensions.dock.bindIDE(this);
            events.emit('projectLoaded', { ide: this, project, purge });
            return res;
        };

        IDE_Morph.prototype.newProject = function () {
            const res = origNewProject.apply(this, arguments);
            events.emit('newProject', { ide: this });
            return res;
        };

        IDE_Morph.prototype.refreshIDE = function () {
            const res = origRefreshIDE.apply(this, arguments);
            events.emit('refreshIDE', { ide: this });
            return res;
        };

        IDE_Morph.prototype.selectSprite = function (sprite, noEmptyRefresh) {
            const res = origSelectSprite.apply(this, arguments);
            events.emit('spriteSelected', {
                ide: this,
                sprite: this.currentSprite,
                noEmptyRefresh
            });
            return res;
        };

        IDE_Morph.prototype.recordUnsavedChanges = function (
            spriteName,
            details
        ) {
            const res = origRecordUnsaved.apply(this, arguments);
            events.emit('userEdit', {
                ide: this,
                spriteName: spriteName || (this.currentSprite && this.currentSprite.name),
                details: details || []
            });
            return res;
        };

        IDE_Morph.prototype.fixLayout = function (situation) {
            const res = origFixLayout.apply(this, arguments);
            events.emit('layoutChanged', { ide: this, situation });
            return res;
        };

        IDE_Morph.prototype.droppedText = function (aString, name, fileType) {
            const ext = isString(name) && name.lastIndexOf('.') > -1 ?
                name.slice(name.lastIndexOf('.')).toLowerCase() : '';
            const payload = {
                ide: this,
                content: aString,
                name: name || '',
                ext,
                fileType: fileType || '',
                handled: false
            };
            events.emit('fileDropped', payload);
            if (payload.handled) {
                return;
            }
            return origDroppedText.apply(this, arguments);
        };

        IDE_Morph.prototype.projectSettingsMenu = function () {
            const menu = origProjectSettingsMenu.apply(this, arguments);
            if (!this.performerMode) {
                events.emit('projectSettingsMenu', { ide: this, menu });
            }
            return menu;
        };
    }

    if (typeof SnapSerializer !== 'undefined' && typeof Scene !== 'undefined') {
        const origLoadScene = SnapSerializer.prototype.loadScene,
            origSceneToXML = Scene.prototype.toXML;

        SnapSerializer.prototype.loadScene = function (xmlNode) {
            const scene = origLoadScene.apply(this, arguments);
            events.emit('sceneDeserialize', {
                serializer: this,
                scene,
                xmlNode
            });
            return scene;
        };

        Scene.prototype.toXML = function (serializer) {
            let xml = origSceneToXML.apply(this, arguments);
            const bag = {
                scene: this,
                serializer,
                attributes: {},
                elements: []
            };
            events.emit('sceneSerialize', bag);

            const attrKeys = Object.keys(bag.attributes || {});
            if (attrKeys.length) {
                const attrStr = attrKeys.map(k =>
                    k + '="' + XML_Element.prototype.escape(
                        String(bag.attributes[k])
                    ) + '"'
                ).join(' ');
                xml = xml.replace('<scene ', '<scene ' + attrStr + ' ');
            }

            if (Array.isArray(bag.elements) && bag.elements.length) {
                const closeIdx = xml.lastIndexOf('</scene>');
                if (closeIdx > -1) {
                    xml = xml.slice(0, closeIdx) +
                        bag.elements.join('') +
                        xml.slice(closeIdx);
                }
            }
            return xml;
        };
    }

    // 6. SnapExtensions primitives for extension discovery & docking /////////

    SnapExtensions.primitives.set(
        'ext_languages()',
        function () {
            return new List(
                SnapExtensions.languages.list().map(lang => lang.id)
            );
        }
    );

    SnapExtensions.primitives.set(
        'ext_dock_mode([mode])',
        function (mode) {
            const ide = this && this.parentThatIsA ?
                this.parentThatIsA(IDE_Morph) : dockState.ide;
            if (!isString(mode) || !mode.trim()) {
                return SnapExtensions.dock.getMode();
            }
            return SnapExtensions.dock.setMode(mode.trim(), ide);
        }
    );
}());
