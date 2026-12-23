package eu.kanade.presentation.more

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Logout
import androidx.compose.material.icons.outlined.AlternateEmail
import androidx.compose.material.icons.outlined.Badge
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Image
import androidx.compose.material.icons.outlined.Password
import androidx.compose.material.icons.outlined.PersonAdd
import androidx.compose.material.icons.outlined.Smartphone
import androidx.compose.material.icons.outlined.Sync
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cafe.adriel.voyager.navigator.LocalNavigator
import coil3.ImageLoader
import coil3.compose.AsyncImage
import coil3.gif.AnimatedImageDecoder
import coil3.gif.GifDecoder
import coil3.request.ImageRequest
import cafe.adriel.voyager.navigator.currentOrThrow
import eu.kanade.domain.sync.SyncPreferences
import eu.kanade.presentation.components.AppBar
import eu.kanade.presentation.more.settings.widget.PreferenceGroupHeader
import eu.kanade.presentation.more.settings.widget.TextPreferenceWidget
import eu.kanade.presentation.util.Screen
import eu.kanade.presentation.util.relativeTimeSpanString
import eu.kanade.tachiyomi.data.sync.SyncDataJob
import eu.kanade.tachiyomi.data.sync.service.TachiyomiWebAccountApi
import eu.kanade.tachiyomi.data.sync.service.TachiyomiWebAccountApi.AccountException
import eu.kanade.tachiyomi.data.sync.service.TachiyomiWebExtensions
import eu.kanade.tachiyomi.data.sync.service.TachiyomiWebSignIn
import eu.kanade.tachiyomi.data.sync.service.TachiyomiWebSyncSnapshot
import eu.kanade.tachiyomi.util.system.toast
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import tachiyomi.presentation.core.components.LabeledCheckbox
import tachiyomi.presentation.core.components.material.Scaffold
import tachiyomi.presentation.core.components.material.padding
import tachiyomi.presentation.core.util.collectAsState
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get
import java.io.ByteArrayOutputStream
import java.text.DateFormat
import java.util.Date

// Tachiyomi Web: your account on your Tachiyomi Web server, like Settings → Account on the website.

/** Pictures already fetched, by "id:version", so lists don't fetch them again. */
private val avatarCache = mutableMapOf<String, ByteArray?>()

/**
 * Its own image loader with an animated decoder: SY's app-wide one shows covers, which are never animated, and
 * would draw an animated GIF or WebP picture as a still image.
 */
private var avatarLoader: ImageLoader? = null

private fun avatarLoader(context: Context): ImageLoader =
    avatarLoader ?: ImageLoader.Builder(context.applicationContext)
        .components {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                add(AnimatedImageDecoder.Factory())
            } else {
                add(GifDecoder.Factory())
            }
        }
        .build()
        .also { avatarLoader = it }

/** An account's picture as the server keeps it (to save it), from the ones already fetched when it can. */
suspend fun tachiyomiWebAvatarBytes(id: String, version: Long): ByteArray? {
    val key = "$id:$version"
    if (version <= 0) return null
    avatarCache[key]?.let { return it }
    return TachiyomiWebAccountApi.avatar(id)?.also { avatarCache[key] = it }
}

/** An account's picture in a circle (animated ones play), or its first letter when it has none. */
@Composable
fun TachiyomiWebAvatar(id: String, version: Long, name: String, size: Dp, modifier: Modifier = Modifier, shape: androidx.compose.ui.graphics.Shape = CircleShape) {
    val context = LocalContext.current
    val key = "$id:$version"
    var bytes by remember(key) { mutableStateOf(avatarCache[key]) }
    LaunchedEffect(key) {
        if (version > 0 && id.isNotEmpty() && !avatarCache.containsKey(key)) {
            val loaded = TachiyomiWebAccountApi.avatar(id)
            avatarCache[key] = loaded
            bytes = loaded
        }
    }
    Box(
        modifier = modifier
            .size(size)
            .clip(shape)
            .background(MaterialTheme.colorScheme.primaryContainer),
        contentAlignment = Alignment.Center,
    ) {
        val image = bytes.takeIf { version > 0 }
        if (image != null) {
            AsyncImage(
                model = remember(key, image) {
                    ImageRequest.Builder(context).data(image).memoryCacheKey("tw-avatar-$key").build()
                },
                imageLoader = avatarLoader(context),
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier = Modifier.size(size),
            )
        } else {
            Text(
                text = name.firstOrNull()?.uppercase() ?: "?",
                color = MaterialTheme.colorScheme.onPrimaryContainer,
                fontSize = (size.value * 0.42f).sp,
                fontWeight = FontWeight.Medium,
            )
        }
    }
}

/**
 * Signed out: a sign-in form (server address, name, password). Signed in during the welcome setup ([inSetup]):
 * who and where. The full account settings are [TachiyomiWebAccountScreen].
 */
@Composable
fun TachiyomiWebAccountForm(inSetup: Boolean, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val focus = LocalFocusManager.current
    val scope = rememberCoroutineScope()
    val prefs = remember { Injekt.get<SyncPreferences>() }

    val savedHost by prefs.clientHost.collectAsState()
    val token by prefs.clientAPIKey.collectAsState()
    val account by prefs.accountName.collectAsState()
    val lastSync by prefs.lastSyncTimestamp.collectAsState()
    val signedIn = token.isNotBlank() && account.isNotBlank()

    var host by rememberSaveable { mutableStateOf(savedHost) }
    var name by rememberSaveable { mutableStateOf("") }
    var password by rememberSaveable { mutableStateOf("") }
    var error by rememberSaveable { mutableStateOf<String?>(null) }
    var busy by rememberSaveable { mutableStateOf(false) }

    val canSignIn = !busy && host.isNotBlank() && name.isNotBlank() && password.isNotEmpty()
    val signIn: () -> Unit = {
        if (canSignIn) {
            focus.clearFocus()
            busy = true
            error = null
            scope.launch {
                try {
                    val signedInAccount = TachiyomiWebSignIn.signIn(host, name, password)
                    TachiyomiWebSignIn.useAccount(context, prefs, host, signedInAccount)
                    password = ""
                    context.toast("Signed in as ${signedInAccount.name}. Syncing your library…")
                } catch (e: Exception) {
                    error = e.message ?: "Sign-in failed"
                } finally {
                    busy = false
                }
            }
        }
    }

    Column(
        modifier = modifier,
        verticalArrangement = Arrangement.spacedBy(MaterialTheme.padding.small),
    ) {
        if (signedIn && inSetup) {
            var me by remember { mutableStateOf<TachiyomiWebAccountApi.Me?>(null) }
            LaunchedEffect(token) { me = runCatching { TachiyomiWebAccountApi.load().me }.getOrNull() }
            val shown = me?.displayName?.ifBlank { null } ?: account
            TachiyomiWebAvatar(me?.id ?: "", me?.avatar ?: 0, shown, 72.dp)
            Text("Signed in as $shown", style = MaterialTheme.typography.titleMedium)
            Text(savedHost, style = MaterialTheme.typography.bodyMedium)
            Text(
                if (lastSync == 0L) "Syncing your library…" else "Last synced ${relativeTimeSpanString(lastSync)}",
                style = MaterialTheme.typography.bodySmall,
            )
            Text(
                "Your library, reading progress, history and categories sync with the website. " +
                    "Your account is at the top of the More tab.",
                style = MaterialTheme.typography.bodySmall,
            )
            Spacer(Modifier.height(8.dp))
            TachiyomiWebServerExtensions()
            return@Column
        }

        Text(
            "Sign in to your Tachiyomi Web server to sync your library, reading progress, history and " +
                "categories with the website and your other devices.",
        )
        OutlinedTextField(
            value = host,
            onValueChange = { host = it },
            modifier = Modifier.fillMaxWidth(),
            label = { Text("Server address") },
            placeholder = { Text("https://manga.example.com") },
            singleLine = true,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, imeAction = ImeAction.Next),
        )
        OutlinedTextField(
            value = name,
            onValueChange = { name = it },
            modifier = Modifier.fillMaxWidth(),
            label = { Text("Name") },
            singleLine = true,
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Next),
        )
        OutlinedTextField(
            value = password,
            onValueChange = { password = it },
            modifier = Modifier.fillMaxWidth(),
            label = { Text("Password") },
            singleLine = true,
            visualTransformation = PasswordVisualTransformation(),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, imeAction = ImeAction.Done),
            keyboardActions = KeyboardActions(onDone = { signIn() }),
        )
        error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
        Button(
            onClick = signIn,
            enabled = canSignIn,
            modifier = Modifier.fillMaxWidth(),
        ) {
            Text(if (busy) "Signing in…" else "Sign in")
        }
        if (inSetup) {
            Text(
                "No server? Skip this with Next: you can sign in later from the More tab.",
                style = MaterialTheme.typography.bodySmall,
            )
        }
    }
}

/** A dialog the account screen shows. */
private sealed interface AccountDialog {
    data object DisplayName : AccountDialog
    data object SignInName : AccountDialog
    data object Password : AccountDialog
    data object SignOut : AccountDialog
    data object AddUser : AccountDialog
    data class User(val user: TachiyomiWebAccountApi.User) : AccountDialog
    data class UserPassword(val user: TachiyomiWebAccountApi.User) : AccountDialog
    data class UserRename(val user: TachiyomiWebAccountApi.User) : AccountDialog
    data class UserRemove(val user: TachiyomiWebAccountApi.User) : AccountDialog
}

/** The account screen opened from the More tab: like Settings → Account on the website. */
class TachiyomiWebAccountScreen : Screen() {

    @Composable
    override fun Content() {
        val navigator = LocalNavigator.currentOrThrow
        val prefs = remember { Injekt.get<SyncPreferences>() }
        val token by prefs.clientAPIKey.collectAsState()
        val account by prefs.accountName.collectAsState()
        val signedIn = token.isNotBlank() && account.isNotBlank()

        Scaffold(
            topBar = {
                AppBar(
                    title = "Account",
                    navigateUp = navigator::pop,
                    scrollBehavior = it,
                )
            },
        ) { contentPadding ->
            if (!signedIn) {
                TachiyomiWebAccountForm(
                    inSetup = false,
                    modifier = Modifier
                        .padding(contentPadding)
                        .verticalScroll(rememberScrollState())
                        .padding(16.dp),
                )
            } else {
                AccountSettings(prefs, Modifier.padding(contentPadding))
            }
        }
    }
}

@Composable
private fun AccountSettings(prefs: SyncPreferences, modifier: Modifier) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val host by prefs.clientHost.collectAsState()
    val token by prefs.clientAPIKey.collectAsState()
    val lastSync by prefs.lastSyncTimestamp.collectAsState()

    var info by remember { mutableStateOf<TachiyomiWebAccountApi.Info?>(null) }
    var loadError by remember { mutableStateOf<String?>(null) }
    var dialog by remember { mutableStateOf<AccountDialog?>(null) }
    var uploading by remember { mutableStateOf(false) }

    fun signOutHere() {
        val oldHost = prefs.clientHost.get()
        val oldToken = prefs.clientAPIKey.get()
        scope.launch { TachiyomiWebSignIn.signOut(oldHost, oldToken) }
        prefs.clientAPIKey.set("")
        prefs.accountName.set("")
        prefs.lastSyncEtag.set("")
        eu.kanade.tachiyomi.data.anime.AnimeSync.forget()
        prefs.feedSynced.delete()
        prefs.searchesSynced.delete()
        TachiyomiWebSyncSnapshot.forget(context)
    }

    /** Runs [block]; a stale token signs this device out, other errors are shown as a toast. */
    fun run(block: suspend () -> Unit) {
        scope.launch {
            try {
                block()
            } catch (e: AccountException) {
                if (e.signedOut) signOutHere()
                context.toast(e.message)
            } catch (e: Exception) {
                context.toast(e.message ?: "Something went wrong")
            }
        }
    }

    LaunchedEffect(token) {
        try {
            info = TachiyomiWebAccountApi.load()
            loadError = null
        } catch (e: AccountException) {
            if (e.signedOut) signOutHere()
            loadError = e.message
        } catch (e: Exception) {
            loadError = e.message
        }
    }

    val pickPicture = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri: Uri? ->
        if (uri == null) return@rememberLauncherForActivityResult
        uploading = true
        run {
            try {
                val (bytes, type) = withContext(Dispatchers.IO) { avatarUpload(context, uri) }
                val me = TachiyomiWebAccountApi.setAvatar(bytes, type)
                if (me != null) info = info?.copy(me = me)
            } finally {
                uploading = false
            }
        }
    }

    val me = info?.me
    val shownName = me?.displayName?.ifBlank { null } ?: me?.name ?: prefs.accountName.get()

    LazyColumn(modifier = modifier) {
        item {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(vertical = 24.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Box(contentAlignment = Alignment.Center) {
                    TachiyomiWebAvatar(
                        id = me?.id ?: "",
                        version = me?.avatar ?: 0,
                        name = shownName,
                        size = 96.dp,
                        modifier = Modifier.clickable(enabled = me != null) { pickPicture.launch("image/*") },
                    )
                    if (uploading) CircularProgressIndicator()
                }
                Spacer(Modifier.height(12.dp))
                Text(shownName, style = MaterialTheme.typography.titleLarge)
                me?.let {
                    Text("@${it.name}${if (it.admin) " · admin" else ""}", style = MaterialTheme.typography.bodyMedium)
                }
                Text(host.removePrefix("https://").removePrefix("http://"), style = MaterialTheme.typography.bodySmall)
            }
        }
        loadError?.let { error ->
            item {
                Text(
                    error,
                    color = MaterialTheme.colorScheme.error,
                    modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
                )
            }
        }

        item { PreferenceGroupHeader("Sync") }
        item {
            TextPreferenceWidget(
                title = "Sync now",
                subtitle = if (lastSync == 0L) "Not synced yet" else "Last synced ${relativeTimeSpanString(lastSync)}",
                icon = Icons.Outlined.Sync,
                onPreferenceClick = {
                    if (!SyncDataJob.isRunning(context)) {
                        SyncDataJob.startNow(context, manual = true)
                        context.toast("Syncing…")
                    } else {
                        context.toast("A sync is already running")
                    }
                },
            )
        }

        item { PreferenceGroupHeader("Extensions") }
        item { TachiyomiWebServerExtensions(Modifier.padding(horizontal = 16.dp, vertical = 8.dp)) }

        if (me != null) {
            item { PreferenceGroupHeader("Profile") }
            item {
                TextPreferenceWidget(
                    title = "Change picture",
                    subtitle = "PNG, JPEG, WebP or GIF",
                    icon = Icons.Outlined.Image,
                    onPreferenceClick = { pickPicture.launch("image/*") },
                )
            }
            if (me.avatar > 0) {
                item {
                    TextPreferenceWidget(
                        title = "Remove picture",
                        icon = Icons.Outlined.Delete,
                        onPreferenceClick = {
                            run { TachiyomiWebAccountApi.removeAvatar()?.let { info = info?.copy(me = it) } }
                        },
                    )
                }
            }
            item {
                TextPreferenceWidget(
                    title = "Display name",
                    subtitle = me.displayName.ifBlank { "Not set: your sign-in name is shown" },
                    icon = Icons.Outlined.Badge,
                    onPreferenceClick = { dialog = AccountDialog.DisplayName },
                )
            }
            item {
                TextPreferenceWidget(
                    title = "Sign-in name",
                    subtitle = "${me.name} · used to sign in",
                    icon = Icons.Outlined.AlternateEmail,
                    onPreferenceClick = { dialog = AccountDialog.SignInName },
                )
            }
            item {
                TextPreferenceWidget(
                    title = "Change password",
                    subtitle = "Signs your other devices out",
                    icon = Icons.Outlined.Password,
                    onPreferenceClick = { dialog = AccountDialog.Password },
                )
            }
        }
        item {
            TextPreferenceWidget(
                title = "Sign out",
                subtitle = "Stop syncing this device. Its library stays on it.",
                icon = Icons.AutoMirrored.Outlined.Logout,
                onPreferenceClick = { dialog = AccountDialog.SignOut },
            )
        }

        info?.apps?.takeIf { it.isNotEmpty() }?.let { apps ->
            item { PreferenceGroupHeader("Devices") }
            items(apps) { app ->
                TextPreferenceWidget(
                    title = app.device.ifBlank { "Android device" },
                    subtitle = "Signed in ${DateFormat.getDateInstance().format(Date(app.created))}",
                    icon = Icons.Outlined.Smartphone,
                )
            }
        }

        info?.users?.let { users ->
            item { PreferenceGroupHeader("Accounts") }
            items(users, key = { it.name }) { user ->
                UserRow(user, me?.name) { dialog = AccountDialog.User(user) }
            }
            item {
                TextPreferenceWidget(
                    title = "Add account",
                    subtitle = "Only admins can add accounts",
                    icon = Icons.Outlined.PersonAdd,
                    onPreferenceClick = { dialog = AccountDialog.AddUser },
                )
            }
        }
        item { Spacer(Modifier.height(24.dp)) }
    }

    val close = { dialog = null }
    fun setUsers(users: List<TachiyomiWebAccountApi.User>?) {
        if (users != null) info = info?.copy(users = users)
    }
    fun setMe(newMe: TachiyomiWebAccountApi.Me?) {
        if (newMe != null) info = info?.copy(me = newMe)
    }
    when (val d = dialog) {
        null -> Unit
        AccountDialog.DisplayName -> FormDialog(
            title = "Display name",
            fields = listOf(Field("Shown in the app (optional)", me?.displayName ?: "")),
            onDismiss = close,
        ) { (displayName) ->
            setMe(TachiyomiWebAccountApi.setDisplayName(displayName.trim()))
        }
        AccountDialog.SignInName -> FormDialog(
            title = "Sign-in name",
            text = "You sign in with it on the website and in the app. Your other devices are signed out.",
            fields = listOf(Field("New sign-in name", me?.name ?: ""), Field("Current password", password = true)),
            onDismiss = close,
        ) { (name, current) ->
            setMe(TachiyomiWebAccountApi.rename(current, name.trim().lowercase()))
            context.toast("Sign-in name changed")
        }
        AccountDialog.Password -> FormDialog(
            title = "Change password",
            text = "Your other devices are signed out and need the new password.",
            fields = listOf(
                Field("Current password", password = true),
                Field("New password", password = true),
                Field("New password again", password = true),
            ),
            onDismiss = close,
        ) { (current, password, again) ->
            require(password == again) { "The new passwords don't match" }
            TachiyomiWebAccountApi.changePassword(current, password)
            context.toast("Password changed")
        }
        AccountDialog.SignOut -> AlertDialog(
            onDismissRequest = close,
            title = { Text("Sign out?") },
            text = { Text("This device stops syncing. Its library stays on it, and on the server.") },
            dismissButton = { TextButton(onClick = close) { Text("Cancel") } },
            confirmButton = {
                TextButton(
                    onClick = {
                        close()
                        signOutHere()
                        context.toast("Signed out. Your library stays on this device.")
                    },
                ) { Text("Sign out") }
            },
        )
        AccountDialog.AddUser -> {
            var admin by remember { mutableStateOf(false) }
            FormDialog(
                title = "Add account",
                fields = listOf(
                    Field("Sign-in name"),
                    Field("Password", password = true),
                    Field("Password again", password = true),
                ),
                extra = {
                    LabeledCheckbox(
                        label = "Admin: can manage accounts and extensions",
                        checked = admin,
                        onCheckedChange = { admin = it },
                    )
                },
                confirmLabel = "Add",
                onDismiss = close,
            ) { (name, password, again) ->
                require(password == again) { "The passwords don't match" }
                setUsers(TachiyomiWebAccountApi.addUser(name.trim().lowercase(), password, admin))
                context.toast("Added ${name.trim().lowercase()}")
            }
        }
        is AccountDialog.User -> {
            val user = d.user
            val self = user.name == me?.name
            AlertDialog(
                onDismissRequest = close,
                title = { Text("${user.displayName.ifBlank { user.name }} (@${user.name})") },
                text = {
                    Column {
                        if (!self) {
                            TextPreferenceWidget(
                                title = "Set a new password",
                                subtitle = "Signs their devices out",
                                onPreferenceClick = { dialog = AccountDialog.UserPassword(user) },
                            )
                            TextPreferenceWidget(
                                title = "Change sign-in name",
                                onPreferenceClick = { dialog = AccountDialog.UserRename(user) },
                            )
                        }
                        TextPreferenceWidget(
                            title = if (user.admin) "Remove admin" else "Make admin",
                            subtitle = if (user.admin) {
                                "Can't manage accounts or extensions any more"
                            } else {
                                "Can manage accounts and extensions"
                            },
                            onPreferenceClick = {
                                close()
                                run {
                                    setUsers(TachiyomiWebAccountApi.setUserAdmin(user.name, !user.admin))
                                    if (self) info = TachiyomiWebAccountApi.load()
                                }
                            },
                        )
                        if (!self) {
                            TextPreferenceWidget(
                                title = "Remove account",
                                onPreferenceClick = { dialog = AccountDialog.UserRemove(user) },
                            )
                        } else {
                            Text(
                                "Change your own sign-in name and password under Profile.",
                                style = MaterialTheme.typography.bodySmall,
                                modifier = Modifier.padding(16.dp),
                            )
                        }
                    }
                },
                confirmButton = { TextButton(onClick = close) { Text("Close") } },
            )
        }
        is AccountDialog.UserPassword -> FormDialog(
            title = "New password for ${d.user.name}",
            text = "Their devices are signed out and need the new password.",
            fields = listOf(Field("New password", password = true), Field("New password again", password = true)),
            onDismiss = close,
        ) { (password, again) ->
            require(password == again) { "The passwords don't match" }
            setUsers(TachiyomiWebAccountApi.setUserPassword(d.user.name, password))
            context.toast("Password set")
        }
        is AccountDialog.UserRename -> FormDialog(
            title = "Rename ${d.user.name}",
            text = "Their devices are signed out; they sign in with the new name.",
            fields = listOf(Field("New sign-in name", d.user.name)),
            onDismiss = close,
        ) { (name) ->
            setUsers(TachiyomiWebAccountApi.renameUser(d.user.name, name.trim().lowercase()))
        }
        is AccountDialog.UserRemove -> AlertDialog(
            onDismissRequest = close,
            title = { Text("Remove ${d.user.name}?") },
            text = { Text("Their account and their synced library are deleted from the server. This can't be undone.") },
            dismissButton = { TextButton(onClick = close) { Text("Cancel") } },
            confirmButton = {
                TextButton(
                    onClick = {
                        close()
                        run { setUsers(TachiyomiWebAccountApi.removeUser(d.user.name)) }
                    },
                ) { Text("Remove", color = MaterialTheme.colorScheme.error) }
            },
        )
    }
}

@Composable
private fun UserRow(user: TachiyomiWebAccountApi.User, myName: String?, onClick: () -> Unit) {
    val label = user.displayName.ifBlank { user.name }
    val subtitle = listOfNotNull(
        "@${user.name}",
        "admin".takeIf { user.admin },
        "you".takeIf { user.name == myName },
    ).joinToString(" · ")
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
            .padding(horizontal = 16.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        TachiyomiWebAvatar(user.id, user.avatar, label, 40.dp)
        Column {
            Text(label, style = MaterialTheme.typography.titleMedium)
            Text(subtitle, style = MaterialTheme.typography.bodySmall)
        }
    }
}

private data class Field(val label: String, val initial: String = "", val password: Boolean = false)

/** A dialog with text fields; [onConfirm] gets their values, and an exception it throws is shown in the dialog. */
@Composable
private fun FormDialog(
    title: String,
    fields: List<Field>,
    onDismiss: () -> Unit,
    text: String? = null,
    extra: (@Composable () -> Unit)? = null,
    confirmLabel: String = "Save",
    onConfirm: suspend (List<String>) -> Unit,
) {
    val scope = rememberCoroutineScope()
    val values = remember { fields.map { mutableStateOf(it.initial) } }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        title = { Text(title) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                text?.let { Text(it, style = MaterialTheme.typography.bodyMedium) }
                fields.forEachIndexed { i, field ->
                    OutlinedTextField(
                        value = values[i].value,
                        onValueChange = { values[i].value = it },
                        label = { Text(field.label) },
                        singleLine = true,
                        visualTransformation = if (field.password) {
                            PasswordVisualTransformation()
                        } else {
                            VisualTransformation.None
                        },
                        keyboardOptions = KeyboardOptions(
                            keyboardType = if (field.password) KeyboardType.Password else KeyboardType.Text,
                        ),
                    )
                }
                extra?.invoke()
                error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
            }
        },
        dismissButton = { TextButton(onClick = onDismiss, enabled = !busy) { Text("Cancel") } },
        confirmButton = {
            TextButton(
                enabled = !busy,
                onClick = {
                    busy = true
                    error = null
                    scope.launch {
                        try {
                            onConfirm(values.map { it.value })
                            onDismiss()
                        } catch (e: Exception) {
                            error = e.message ?: "Something went wrong"
                        } finally {
                            busy = false
                        }
                    }
                },
            ) { Text(if (busy) "…" else confirmLabel) }
        },
    )
}

/**
 * The picked picture as the server takes it: a GIF as it is (it may be animated, up to 10 MB), anything else
 * shrunk to at most 512 px and sent as JPEG, well under the server's 512 KB.
 */
private fun avatarUpload(context: android.content.Context, uri: Uri): Pair<ByteArray, String> {
    val bytes = context.contentResolver.openInputStream(uri)?.use { it.readBytes() }
        ?: throw IllegalStateException("Can't read that picture")
    if (bytes.size > 6 && String(bytes, 0, 4, Charsets.US_ASCII) == "GIF8") {
        check(bytes.size <= 10 * 1024 * 1024) { "Too large (a GIF can be at most 10 MB)" }
        return bytes to "image/gif"
    }
    val bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
        ?: throw IllegalStateException("Use a PNG, JPEG, WebP or GIF image")
    val scale = minOf(1f, 512f / maxOf(bitmap.width, bitmap.height))
    val scaled = if (scale < 1f) {
        Bitmap.createScaledBitmap(bitmap, (bitmap.width * scale).toInt(), (bitmap.height * scale).toInt(), true)
    } else {
        bitmap
    }
    val out = ByteArrayOutputStream()
    scaled.compress(Bitmap.CompressFormat.JPEG, 90, out)
    return out.toByteArray() to "image/jpeg"
}

/**
 * Tachiyomi Web: the extensions installed on your server, with a button that installs the ones this app doesn't
 * have (adding their repositories, installing inside the app). Shown in the welcome setup and the Account page.
 */
@Composable
fun TachiyomiWebServerExtensions(modifier: Modifier = Modifier) {
    val changes by TachiyomiWebExtensions.changes.collectAsState()
    val progress by TachiyomiWebExtensions.progress.collectAsState()
    val installed by TachiyomiWebExtensions.installedPackages.collectAsState(emptySet())
    var status by remember { mutableStateOf<TachiyomiWebExtensions.Status?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(changes, installed) {
        try {
            status = TachiyomiWebExtensions.status()
            error = null
        } catch (e: Exception) {
            error = e.message ?: "Couldn't reach the server"
        }
    }

    Column(modifier = modifier, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        val s = status
        when {
            progress.running -> {
                Text(
                    if (progress.total > 0) {
                        "Installing ${progress.current} (${progress.done + 1} of ${progress.total})…"
                    } else {
                        progress.current
                    },
                    style = MaterialTheme.typography.bodyMedium,
                )
                if (progress.total > 0) {
                    LinearProgressIndicator(
                        progress = { (progress.done.toFloat() / progress.total).coerceIn(0f, 1f) },
                        modifier = Modifier.fillMaxWidth(),
                    )
                } else {
                    LinearProgressIndicator(modifier = Modifier.fillMaxWidth())
                }
                return@Column
            }
            error != null && s == null -> Text(
                "Couldn't check your server's extensions: $error",
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.error,
            )
            s == null -> Text("Checking your server's extensions…", style = MaterialTheme.typography.bodyMedium)
            s.server.isEmpty() -> Text(
                "Your server has no extensions installed.",
                style = MaterialTheme.typography.bodyMedium,
            )
            s.todo.isEmpty() -> Text(
                "All ${s.server.size} of your server's extensions are in this app, up to date.",
                style = MaterialTheme.typography.bodyMedium,
            )
            else -> {
                Text(
                    buildString {
                        append("Your server has ${s.server.size} extensions.")
                        if (s.missing.isNotEmpty()) {
                            append(" ${s.missing.size} of them ")
                            append(if (s.missing.size == 1) "isn't" else "aren't")
                            append(" in this app: ${s.missing.joinToString(", ") { it.name }}.")
                        }
                        if (s.updates.isNotEmpty()) {
                            append(" ${s.updates.size} ")
                            append(if (s.updates.size == 1) "has" else "have")
                            append(" a newer version there: ${s.updates.joinToString(", ") { it.name }}.")
                        }
                    },
                    style = MaterialTheme.typography.bodyMedium,
                )
                Button(onClick = { TachiyomiWebExtensions.installMissing() }, modifier = Modifier.fillMaxWidth()) {
                    Text(
                        when {
                            s.missing.isEmpty() && s.updates.size == 1 -> "Update it"
                            s.missing.isEmpty() -> "Update all ${s.updates.size}"
                            s.todo.size == 1 -> "Install it"
                            s.updates.isEmpty() -> "Install all ${s.missing.size}"
                            else -> "Install and update all ${s.todo.size}"
                        },
                    )
                }
                Text(
                    "They're installed inside the app, without asking for each one.",
                    style = MaterialTheme.typography.bodySmall,
                )
            }
        }
        // how the last install went
        if (!progress.running && progress.total > 0) {
            Text(
                buildString {
                    append("Installed ${progress.installed} of ${progress.total}.")
                    if (progress.failed.isNotEmpty()) {
                        append(" Couldn't install: ${progress.failed.joinToString(", ")}.")
                    }
                },
                style = MaterialTheme.typography.bodySmall,
                color = if (progress.failed.isEmpty()) {
                    MaterialTheme.colorScheme.primary
                } else {
                    MaterialTheme.colorScheme.error
                },
            )
        }
        progress.error?.takeIf { !progress.running }?.let {
            Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
        }
    }
}
