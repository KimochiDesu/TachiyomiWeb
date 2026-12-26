package eu.kanade.tachiyomi.ui.anime

import eu.kanade.tachiyomi.util.system.toast
import eu.kanade.tachiyomi.data.anime.TwNsfw
import androidx.compose.ui.platform.LocalContext
import androidx.compose.runtime.collectAsState
import android.widget.Toast
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.ArrowDownward
import androidx.compose.material.icons.outlined.ArrowUpward
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import cafe.adriel.voyager.navigator.LocalNavigator
import cafe.adriel.voyager.navigator.currentOrThrow
import eu.kanade.presentation.util.Screen
import eu.kanade.tachiyomi.data.anime.AnimeCategoryRec
import eu.kanade.tachiyomi.data.anime.AnimeLibrary

/** Tachiyomi Web: the anime library's categories (kept apart from manga ones, and synced with the website's). */
class AnimeCategoriesScreen : Screen() {

    @OptIn(ExperimentalMaterial3Api::class)
    @Composable
    override fun Content() {
        val navigator = LocalNavigator.currentOrThrow
        val categories by rememberAnimeQuery { AnimeLibrary.db.categories() }
        var editing by remember { mutableStateOf<AnimeCategoryRec?>(null) }
        var adding by remember { mutableStateOf(false) }
        var deleting by remember { mutableStateOf<AnimeCategoryRec?>(null) }
        val all = categories.orEmpty()
        val nsfw by TwNsfw.on.collectAsState()
        // the tagged ones are named only in the NSFW view
        val list = all.filter { nsfw || !it.nsfw }
        val context = LocalContext.current
        fun move(from: Int, to: Int) = AnimeLibrary.moveCategory(list[from].id, all.indexOf(list[to]) - all.indexOf(list[from]))

        Scaffold(
            topBar = {
                TopAppBar(
                    navigationIcon = {
                        IconButton(onClick = { navigator.pop() }) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back") }
                    },
                    title = { Text("Edit anime categories") },
                )
            },
            floatingActionButton = {
                ExtendedFloatingActionButton(
                    onClick = { adding = true },
                    icon = { Icon(Icons.Outlined.Add, contentDescription = null) },
                    text = { Text("Add") },
                )
            },
        ) { padding ->
            if (categories != null && list.isEmpty()) {
                Column(Modifier.padding(padding).fillMaxSize().padding(32.dp), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
                    Text("No categories yet", style = MaterialTheme.typography.titleMedium)
                    Text(
                        "Categories sort your anime library into tabs. They sync with the website's anime categories.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(top = 6.dp),
                    )
                }
                return@Scaffold
            }
            LazyColumn(Modifier.padding(padding).fillMaxSize(), contentPadding = PaddingValues(bottom = 96.dp)) {
                items(list, key = { it.id }) { c ->
                    val i = list.indexOf(c)
                    Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 4.dp, top = 4.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(c.name, modifier = Modifier.weight(1f))
                        IconButton(enabled = i > 0, onClick = { move(i, i - 1) }) { Icon(Icons.Outlined.ArrowUpward, contentDescription = "Move up") }
                        IconButton(enabled = i < list.lastIndex, onClick = { move(i, i + 1) }) { Icon(Icons.Outlined.ArrowDownward, contentDescription = "Move down") }
                        eu.kanade.presentation.category.components.NsfwButton(c.nsfw) {
                            AnimeLibrary.tagCategory(c.id, !c.nsfw)
                            if (!c.nsfw) context.toast("${c.name} ${TwNsfw.HIDDEN}", Toast.LENGTH_LONG)
                        }
                        IconButton(onClick = { editing = c }) { Icon(Icons.Outlined.Edit, contentDescription = "Rename") }
                        IconButton(onClick = { deleting = c }) { Icon(Icons.Outlined.Delete, contentDescription = "Delete") }
                    }
                }
            }
        }
        if (adding) {
            NameDialog("Add category", "", all.map { it.name }, onDismiss = { adding = false }) { AnimeLibrary.addCategory(it) }
        }
        editing?.let { c ->
            NameDialog("Rename category", c.name, all.filter { it.id != c.id }.map { it.name }, onDismiss = { editing = null }) { AnimeLibrary.renameCategory(c.id, it) }
        }
        deleting?.let { c ->
            AlertDialog(
                onDismissRequest = { deleting = null },
                title = { Text("Delete category") },
                text = { Text("Delete \"${c.name}\"? The anime in it stay in your library.") },
                confirmButton = {
                    TextButton(onClick = {
                        AnimeLibrary.deleteCategory(c.id)
                        deleting = null
                    }) { Text("Delete") }
                },
                dismissButton = { TextButton(onClick = { deleting = null }) { Text("Cancel") } },
            )
        }
    }
}

@Composable
private fun NameDialog(title: String, initial: String, taken: List<String>, onDismiss: () -> Unit, onDone: (String) -> Unit) {
    var name by remember { mutableStateOf(initial) }
    val clash = taken.any { it.equals(name.trim(), ignoreCase = true) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        text = {
            OutlinedTextField(
                value = name,
                onValueChange = { name = it },
                singleLine = true,
                label = { Text("Name") },
                isError = clash,
                supportingText = if (clash) ({ Text("There's a category with this name") }) else null,
            )
        },
        confirmButton = {
            TextButton(enabled = name.isNotBlank() && !clash, onClick = {
                onDone(name)
                onDismiss()
            }) { Text("OK") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}

/** Picks the categories of a show (on adding it to the library, or from its page). */
@Composable
fun AnimeCategoryPicker(selected: List<Long>, onEdit: () -> Unit, onDismiss: () -> Unit, onDone: (List<Long>) -> Unit) {
    val categories by rememberAnimeQuery { AnimeLibrary.db.categories() }
    var picked by remember { mutableStateOf(selected.toSet()) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Set categories") },
        text = {
            Column {
                categories.orEmpty().forEach { c ->
                    Row(
                        Modifier.fillMaxWidth().clickable { picked = if (c.id in picked) picked - c.id else picked + c.id },
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Checkbox(checked = c.id in picked, onCheckedChange = { picked = if (it) picked + c.id else picked - c.id })
                        Text(c.name)
                    }
                }
                if (categories?.isEmpty() == true) Text("No categories yet")
            }
        },
        confirmButton = {
            TextButton(onClick = {
                onDone(categories.orEmpty().map { it.id }.filter { it in picked })
                onDismiss()
            }) { Text("OK") }
        },
        dismissButton = {
            Row {
                TextButton(onClick = {
                    onDismiss()
                    onEdit()
                }) { Text("Edit") }
                Spacer(Modifier.width(8.dp))
                TextButton(onClick = onDismiss) { Text("Cancel") }
            }
        },
    )
}

@Composable
private fun Spacer(modifier: Modifier) = androidx.compose.foundation.layout.Spacer(modifier)
