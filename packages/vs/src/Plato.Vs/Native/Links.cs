using System;
using System.Diagnostics;

namespace Plato.Vs.Native
{
    /// <summary>
    /// D49ij: opens a web link in the system browser. Only http and https are
    /// accepted: the shared host has already refused every other scheme, and
    /// the shell checks again so no other scheme can ever reach the shell.
    /// </summary>
    internal static class Links
    {
        public static bool IsWeb(string? url) => TryWebUri(url, out _);

        public static bool Open(string? url)
        {
            if (!TryWebUri(url, out var uri))
            {
                return false;
            }

            try
            {
                Process.Start(new ProcessStartInfo
                {
                    FileName = uri!.AbsoluteUri,
                    UseShellExecute = true,
                });
                return true;
            }
            catch (Exception)
            {
                return false;
            }
        }

        private static bool TryWebUri(string? url, out Uri? uri)
        {
            uri = null;
            if (string.IsNullOrWhiteSpace(url))
            {
                return false;
            }

            if (!Uri.TryCreate(url.Trim(), UriKind.Absolute, out var parsed)
                || (parsed.Scheme != Uri.UriSchemeHttp && parsed.Scheme != Uri.UriSchemeHttps))
            {
                return false;
            }

            uri = parsed;
            return true;
        }
    }
}
