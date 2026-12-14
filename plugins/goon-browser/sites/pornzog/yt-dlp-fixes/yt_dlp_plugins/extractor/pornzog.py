# yt-dlp support for pornzog.com video pages, loaded only for pornzog downloads
# (Goon Browser passes --plugin-dirs <plugin>/sites/pornzog to yt-dlp).
#
# pornzog.com/video/<id>/<slug>/ shows the video in an iframe from a partner site:
#     <iframe src="https://<partner>/embed/<partner id>/?promo=...">
# Every partner (upornia, txxx, keporn, fuxxx, blackporn.tube, ...) answers the same API that
# yt-dlp's txxx code uses (/api/videofile.php), but yt-dlp only knows a few of their domains.
# This reads the iframe and calls that API on whichever partner it names.
# Checked 2026-12-14.

import re

from yt_dlp.extractor.common import InfoExtractor
from yt_dlp.extractor.txxx import get_formats
from yt_dlp.utils import ExtractorError, int_or_none


class PornZogIE(InfoExtractor):
    IE_NAME = 'pornzog'
    _VALID_URL = r'https?://(?:www\.)?pornzog\.com/video/(?P<id>\d+)(?:/(?P<display_id>[^/?#]+))?'

    def _real_extract(self, url):
        video_id, display_id = self._match_valid_url(url).group('id', 'display_id')
        page = self._download_webpage(url, video_id)
        m = re.search(r'<iframe[^>]+src=["\'](?:https?:)?//(?:www\.)?(?P<host>[^/"\']+)/+embed/(?P<id>\d+)', page)
        if not m:
            raise ExtractorError('No partner player on this pornzog page', expected=True)
        host, pid = m.group('host', 'id')
        headers = {'Referer': f'https://{host}/', 'X-Requested-With': 'XMLHttpRequest'}
        video_file = self._download_json(
            f'https://{host}/api/videofile.php?video_id={pid}&lifetime=8640000', pid,
            note=f'Downloading video file info from {host}', headers=headers)
        if isinstance(video_file, dict) and video_file.get('error'):
            raise ExtractorError(f'{host} said: {video_file["error"]}', expected=True)
        formats = get_formats(host, video_file or [])
        if not formats:
            raise ExtractorError(f'{host} returned no video file', expected=True)
        return {
            'id': video_id,
            'display_id': display_id,
            'title': self._og_search_title(page, default=None) or display_id or video_id,
            'thumbnail': self._og_search_thumbnail(page, default=None),
            'duration': int_or_none(self._html_search_meta('og:video:duration', page, default=None)),
            'age_limit': 18,
            'formats': formats,
            'http_headers': {'Referer': f'https://{host}/'},
            'uploader': host,
        }
