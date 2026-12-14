# SPDX-FileCopyrightText: Copyright (c) 2024 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
# SPDX-License-Identifier: LicenseRef-NvidiaProprietary
#
# NVIDIA CORPORATION, its affiliates and licensors retain all intellectual
# property and proprietary rights in and to this material, related
# documentation and any modifications thereto. Any use, reproduction,
# disclosure or distribution of this material and related documentation
# without an express license agreement from NVIDIA CORPORATION or
# its affiliates is strictly prohibited.

import asyncio

import carb.settings
import omni.ext
import omni.kit.app
import omni.ui as ui
from omni.kit.viewport.utility import get_active_viewport, next_viewport_frame_async

from .window import MedVerseWindow

_window: MedVerseWindow | None = None


def get_window() -> MedVerseWindow | None:
    """The MedVerse XR panel, for scripts and tests."""
    return _window


class MedVerseAnatomyExtension(omni.ext.IExt):
    """Connects the editor to the MedVerse XR backend and shows segmented anatomy in the viewport."""

    def on_startup(self, _ext_id):
        global _window
        settings = carb.settings.get_settings()
        backend_url = settings.get("/exts/medverse.anatomy/backend_url") or "http://127.0.0.1:8000"
        open_latest_scene = bool(settings.get("/exts/medverse.anatomy/open_latest_scene"))
        _window = MedVerseWindow("MedVerse XR", backend_url)
        asyncio.ensure_future(self._arrange(_window, open_latest_scene))

    async def _arrange(self, window: MedVerseWindow, open_latest_scene: bool):
        # The main layout creates the Viewport window a few frames after startup.
        for _ in range(10):
            await omni.kit.app.get_app().next_update_async()
        viewport = ui.Workspace.get_window("Viewport")
        if window is _window and viewport:
            window.dock_in(viewport, ui.DockPosition.RIGHT, 0.38)
        viewport_api = get_active_viewport()
        if window is _window and open_latest_scene and viewport_api:
            # Replace the startup stage only once the docked layout has rendered: a viewport
            # resize while the stage is being swapped raises inside the viewport widget.
            await next_viewport_frame_async(viewport_api, n_frames=2)
            if window is _window:
                await window.open_latest_scene()
        if window is _window:
            window.live.start()  # the Heart Explorer page's view only now: it may open a scene too

    def on_shutdown(self):
        global _window
        if _window:
            _window.destroy()
            _window = None
