# yt-dlp fix for eporner, loaded only for eporner downloads
# (Goon Browser passes --plugin-dirs <plugin>/sites/eporner to yt-dlp).
#
# Problem: when logged in, the video page contains two 32-character hashes:
#     EP.user.hash='...'                (your account)
#     EP.video.player.hash = '...'      (the video)
# yt-dlp's eporner code grabs the first one, and the site answers
# "Authorization failed". This makes it use the video's player hash.
#
# Performers/tags are NOT read here any more - site.py does that.
# Delete this file once yt-dlp fixes its eporner support upstream
# (test: download an eporner video without it).

import re

from yt_dlp.extractor.eporner import EpornerIE


class EpornerPlayerHashIE(EpornerIE, plugin_name='playerhash'):
    def _search_regex(self, pattern, string, name, *args, **kwargs):
        if name == 'hash' and isinstance(string, str):
            m = re.search(r'player\.hash\s*[:=]\s*["\']([\da-f]{32})', string)
            if m:
                return m.group(1)
        return super()._search_regex(pattern, string, name, *args, **kwargs)
