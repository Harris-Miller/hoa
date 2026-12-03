# Restore the last prompt's Session configuration

A Tracked session records its non-mode Config option values when a Prompt turn begins. On activation, the Harness reapplies those values after load or resume, setting the model before the remaining options. This amends [ADR 0016](./0016-cache-harness-history-and-config-option-index.md), where the load response won.

A saved value that the agent no longer offers falls back to the option's valid Recommended value or current value. The Composer reports the fallback. Neither activation nor a Config change rewrites the record; the next Send saves the values in use. Mode options are excluded because the agent may change them during a turn. Hidden models remain valid.

The per-record values apply on the next activation, including when another instance updates the record, as in [ADR 0024](./0024-session-directories-edit-on-next-activate.md). This preserves the decision in [ADR 0007](./0007-config-option-index-via-config-probe.md) against overwriting durable defaults on every Config change. Records without saved values retain their previous behavior.
