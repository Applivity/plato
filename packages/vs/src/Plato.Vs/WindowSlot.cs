namespace Plato.Vs
{
    /// <summary>
    /// What one Plato window needs before its pane exists. The instance id
    /// addresses the Visual Studio frame; the state id names the window's own
    /// live-state file and is never reused, so a new window cannot inherit a
    /// closed window's conversation. A restored frame keeps the state id and
    /// number its mapping saved and opens its chat once its root is known:
    /// the saved conversation when its state has one, a live page otherwise.
    /// D49jw: a frame restored before its solution opened has no root yet;
    /// once the root is known it adopts the state id and number the mapping
    /// saved for its frame and opens, so it never stays blank.
    /// </summary>
    public sealed class WindowSlot
    {
        public WindowSlot(
            int instanceId,
            string stateId,
            int number,
            string? root = null,
            bool skipAutoOpen = false)
        {
            InstanceId = instanceId;
            StateId = stateId;
            Number = number;
            Root = root;
            SkipAutoOpen = skipAutoOpen;
        }

        public int InstanceId { get; }

        public string StateId { get; internal set; }

        /// <summary>The number the user sees in the caption; 1 for the first.</summary>
        public int Number { get; internal set; }

        /// <summary>The project whose mapping owns this window, when there is one.</summary>
        public string? Root { get; internal set; }

        /// <summary>
        /// True for a frame restored before its solution root could be read:
        /// the pane waits and is opened when the root arrives (D49jw).
        /// </summary>
        public bool SkipAutoOpen { get; }
    }
}
