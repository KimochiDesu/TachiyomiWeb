-keep class eu.kanade.tachiyomi.source.model.** { public protected *; }
-keep class eu.kanade.tachiyomi.source.online.** { public protected *; }
-keep class eu.kanade.tachiyomi.source.** extends eu.kanade.tachiyomi.source.Source { public protected *; }

-keep,allowoptimization class eu.kanade.tachiyomi.util.JsoupExtensionsKt { public protected *; }

-keep class exh.metadata.** { public protected *; }
# Aniyomi anime extensions (Tachiyomi Web)
-keep class eu.kanade.tachiyomi.animesource.** { public protected *; }
-keep class fi.iki.elonen.** { public protected *; }
