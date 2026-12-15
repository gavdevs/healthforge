package com.loosewire.healthforge

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import com.loosewire.healthforge.workout.LocalWorkoutEntry
import com.loosewire.healthforge.workout.WorkoutEntry
import com.loosewire.healthforge.workout.WorkoutEnv
import com.loosewire.healthforge.workout.WorkoutTodayScreen
import com.thelightphone.sdk.InitialScreen
import com.thelightphone.sdk.SealedLightActivity
import com.thelightphone.sdk.rememberKeyboardOptions
import com.thelightphone.sdk.ui.LightBarButton
import com.thelightphone.sdk.ui.LightTextField
import com.thelightphone.sdk.ui.LightTextInputEditor
import com.thelightphone.sdk.ui.LightTheme
import com.thelightphone.sdk.ui.LightThemeColors
import com.thelightphone.sdk.ui.LightThemeTokens
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

private val SERVER_URL = stringPreferencesKey("healthforge_server_url")
private val SERVER_ACCEPTED = booleanPreferencesKey("healthforge_server_accepted")

/** The tailnet address of the household instance; HTTPS once a front door exists. */
private const val DEFAULT_SERVER = "http://isengard:8091"

private data class ServerSetup(
    val url: String = DEFAULT_SERVER,
    val accepted: Boolean = false,
    val error: String? = null,
    val saving: Boolean = false,
    val loaded: Boolean = false,
)

/**
 * The app's one entry point: server setup first, then four wheel-scrolled
 * sections sharing the same diary and logging state.
 */
@InitialScreen
class HealthForgeHomeScreen(activity: SealedLightActivity) : NativeScreen<Unit>(activity) {
    private val setup = MutableStateFlow(ServerSetup())
    private var workspace by mutableStateOf<Workspace?>(null)

    override fun willShow() {
        // The shutter opens the scanner from here (and only from here): the key
        // is claimed on every screen, so it can never reach LightOS's camera.
        cameraKeyAction = { openScanner() }
        if (setup.value.loaded) {
            workspace?.show()
            return
        }
        scope.launch {
            try {
                val preferences = lightContext.dataStore.data.first()
                setup.value = ServerSetup(
                    url = preferences[SERVER_URL] ?: DEFAULT_SERVER,
                    accepted = preferences[SERVER_ACCEPTED] ?: false,
                    loaded = true,
                )
                if (setup.value.accepted) openWorkspace(setup.value.url)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                setup.value = setup.value.copy(
                    loaded = true,
                    error = error.message ?: "Could not read setup.",
                )
            }
        }
    }

    override fun willHide() {
        workspace?.hide()
        super.willHide()
    }

    override fun onScreenDestroy() {
        workspace?.close()
        super.onScreenDestroy()
    }

    private val editText: EditNativeText = { title, initial, onSubmit ->
        navigateTo({ TextEditorScreen(it, title, initial) }, onSubmit)
    }

    private fun openWorkspace(url: String) {
        val current = workspace
        if (current?.url == url) return
        current?.close()
        workspace = Workspace(
            url = url,
            client = HealthForgeClient(url),
            cache = ReadCache(lightContext.dataStore, url),
            dataStore = lightContext.dataStore,
            scope = scope,
            editText = editText,
            editWeight = { draft, onSubmit -> navigateTo({ WeightEditorScreen(it, draft) }, onSubmit) },
            openFoodAction = { hit -> openAmountFor(hit) },
            openRecipeAction = { recipe -> openAmountForRecipe(recipe) },
            scanAction = { openScanner() },
            typeBarcodeAction = { typeBarcode() },
        ).also { it.show() }
    }

    private fun openAmountFor(hit: FoodHit, status: String? = null) {
        val current = workspace ?: return
        navigateTo({ AmountScreen(it, AmountTarget.Food(hit, status)) { grams, mealType ->
            current.logHit(hit, grams, mealType)
        } }, null)
    }

    /**
     * Camera → barcode → the same grams screen a search reaches.
     *
     * The scanner pops itself with the decoded value, this screen then asks the
     * server, and the answer decides the next screen. A scan never opens a
     * second logging path: found lands on [AmountScreen], nothing else leaves
     * this flow without a food.
     */
    private fun openScanner() {
        if (!setup.value.accepted || workspace == null) return
        navigateTo({ ScanScreen(it) }, { barcode -> openBarcode(barcode) })
    }

    /**
     * The code, typed. Same chain, same screens: a barcode the camera will not
     * read (a curved pack, a dim kitchen) is still one number away.
     */
    private fun typeBarcode() {
        if (!setup.value.accepted || workspace == null) return
        editText("Barcode", "") { text ->
            val digits = text.trim()
            if (digits.isNotEmpty()) openBarcode(digits)
        }
    }

    private fun openBarcode(barcode: String) {
        val current = workspace ?: return
        navigateTo({ BarcodeScreen(it, barcode, current.client) }, { outcome ->
            when (outcome) {
                is BarcodeOutcome.Food -> openAmountFor(outcome.hit, outcome.status)
                BarcodeOutcome.Rescan -> openScanner()
            }
        })
    }

    private fun openAmountForRecipe(recipe: RecipeCard) {
        val current = workspace ?: return
        navigateTo({ AmountScreen(it, AmountTarget.Recipe(recipe)) { grams, mealType ->
            current.logRecipe(recipe, grams, mealType)
        } }, null)
    }

    private fun openServerSettings(current: Workspace) {
        navigateTo({ ServerSettingsScreen(it, current.url) }, ::openWorkspace)
    }

    private fun openCarbohydrate(current: Workspace) {
        navigateTo({ WorkspaceScreen(it, current, "Carbohydrate detail", labelLayout = true) { day ->
            CarbohydrateSection(day)
        } })
    }

    private fun openMicronutrients(current: Workspace) {
        navigateTo({ WorkspaceScreen(it, current, "Micronutrients", labelLayout = true) { day ->
            MicronutrientsSection(day)
        } })
    }

    /**
     * W9: the one way into the rebuilt workout screens. Today, Session, Set and
     * History all share the workspace's origin, cache and draft store.
     */
    private fun openWorkoutToday(current: Workspace) {
        navigateTo({ WorkoutTodayScreen(it, current.workouts) })
    }

    private fun openWorkout(current: Workspace, key: WorkoutKey, session: WorkoutSession) {
        val state = current.store.state.value
        navigateTo({
            WorkoutScreen(it, current.client, current.store, current.url, key, session, state.workoutCached, state.unitsDisplay)
        })
    }

    private fun openRecipes(current: Workspace) {
        navigateTo({ WorkspaceScreen(it, current, "Recipes") { day -> RecipesSection(current, day) } })
    }

    @Composable
    override fun Content() {
        val state by setup.collectAsState()
        val current = workspace
        if (!state.loaded) {
            Frame("HealthForge", backLabel = "") { BodyText("Opening…", secondary = true) }
        } else if (current != null && state.accepted) {
            val section by current.section.collectAsState()
            val day by current.store.state.collectAsState()
            CompositionLocalProvider(
                LocalWorkoutEntry provides WorkoutEntry(current.workouts) { openWorkoutToday(current) },
            ) {
                Frame(
                    section.label,
                    backLabel = "",
                    main = section,
                    onMain = {
                        current.section.value = it
                        current.refresh(clearNotice = true)
                    },
                    scrollKey = current.url to section,
                    right = LightBarButton.Text("Server", onClick = { openServerSettings(current) }),
                    labelLayout = section == MainSection.Today,
                    footer = { FooterNotice(day) },
                ) {
                    when (section) {
                        MainSection.Today -> TodaySection(
                            day, { openCarbohydrate(current) }, { openMicronutrients(current) },
                            { key, session -> openWorkout(current, key, session) },
                        )
                        MainSection.Log -> LogSection(current, day) { openRecipes(current) }
                        MainSection.Body -> BodySection(current, day)
                        MainSection.Plan -> PlanSection(
                            day,
                            openWorkout = { key, session -> openWorkout(current, key, session) },
                            openWorkoutToday = { openWorkoutToday(current) },
                        )
                    }
                }
            }
        } else {
            Frame("Server", backLabel = "Close") {
                ServerForm(
                    state,
                    onEdit = {
                        editText("Server origin", state.url) { url ->
                            setup.value = setup.value.copy(url = url, error = null)
                        }
                    },
                    onSave = {
                        scope.launch {
                            saveServer(setup, lightContext.dataStore)?.let(::openWorkspace)
                        }
                    },
                )
            }
        }
    }
}

private class ServerSettingsScreen(
    activity: SealedLightActivity,
    url: String,
) : NativeScreen<String>(activity) {
    private val setup = MutableStateFlow(ServerSetup(url = url, loaded = true))

    @Composable
    override fun Content() {
        val state by setup.collectAsState()
        Frame("Server") {
            ServerForm(
                state,
                onEdit = {
                    navigateTo({ TextEditorScreen(it, "Server origin", state.url) }, { url ->
                        setup.value = setup.value.copy(url = url, error = null)
                    })
                },
                onSave = { scope.launch { saveServer(setup, lightContext.dataStore)?.let { goBack(it) } } },
            )
        }
    }
}

@Composable
private fun ServerForm(state: ServerSetup, onEdit: () -> Unit, onSave: () -> Unit) {
    BodyText("Choose a HealthForge server you trust.")
    LightTextField("Server origin", state.url, "http://your-server:8091", onClick = {
        if (!state.saving) onEdit()
    })
    ActionButton("Edit server URL", !state.saving, action = onEdit)
    BodyText(
        if (state.url.startsWith("https://")) "HTTPS checks the server certificate."
        else "HTTP is unencrypted. Only use a trusted server and network.",
        secondary = true,
    )
    BodyText("Uses this server's existing public API. No additional login.", secondary = true)
    state.error?.let { BodyText(it) }
    ActionButton(
        if (state.saving) "Saving…" else "Trust this server and save",
        !state.saving,
        action = onSave,
    )
}

private suspend fun saveServer(setup: MutableStateFlow<ServerSetup>, dataStore: DataStore<Preferences>): String? {
    if (setup.value.saving) return null
    setup.value = setup.value.copy(saving = true, error = null)
    return try {
        val url = normalizeServerUrl(setup.value.url)
        dataStore.edit { preferences ->
            preferences[SERVER_URL] = url
            preferences[SERVER_ACCEPTED] = true
        }
        setup.value = ServerSetup(url, accepted = true, loaded = true)
        url
    } catch (cancelled: CancellationException) {
        setup.value = setup.value.copy(saving = false)
        throw cancelled
    } catch (error: Exception) {
        setup.value = setup.value.copy(saving = false, error = error.message ?: "Could not save setup.")
        null
    }
}

private class WorkspaceScreen(
    activity: SealedLightActivity,
    private val workspace: Workspace,
    private val title: String,
    private val labelLayout: Boolean = false,
    private val body: @Composable (TodayState) -> Unit,
) : NativeScreen<Unit>(activity) {
    override fun willShow() = workspace.show()

    override fun willHide() {
        workspace.hide()
        super.willHide()
    }

    @Composable
    override fun Content() {
        val day by workspace.store.state.collectAsState()
        Frame(title, labelLayout = labelLayout, footer = { FooterNotice(day) }) { body(day) }
    }
}

internal class Workspace(
    val url: String,
    internal val client: HealthForgeClient,
    cache: ReadCache,
    dataStore: DataStore<Preferences>,
    private val scope: kotlinx.coroutines.CoroutineScope,
    val editText: EditNativeText,
    val editWeight: (WeightDraft, (Double) -> Unit) -> Unit,
    private val openFoodAction: (FoodHit) -> Unit,
    private val openRecipeAction: (RecipeCard) -> Unit,
    private val scanAction: () -> Unit,
    private val typeBarcodeAction: () -> Unit,
) {
    val store = HealthForgeStore(client, scope, cache)
    val workouts = WorkoutEnv(client, cache, dataStore, url)
    val search = FoodSearchStore(client, scope, cache)
    val section = MutableStateFlow(MainSection.Today)
    val query = MutableStateFlow("")
    private val engagement = EngagementTracker(client)

    fun show() {
        store.resume()
        refresh()
        scope.launch { engagement.appOpen() }
    }
    fun hide() = store.stop()
    fun refresh(clearNotice: Boolean = false) = store.refresh(clearNotice)

    fun logHit(hit: FoodHit, grams: Double, mealType: String) {
        store.logHit(hit, grams, mealType)
    }

    fun logRecipe(recipe: RecipeCard, grams: Double, mealType: String) {
        store.logRecipe(recipe, grams, mealType)
    }

    fun startSearch(text: String) {
        query.value = text
        search.search(text)
    }

    fun openFood(hit: FoodHit) = openFoodAction(hit)
    fun openRecipe(recipe: RecipeCard) = openRecipeAction(recipe)
    fun openScanner() = scanAction()
    fun typeBarcode() = typeBarcodeAction()

    fun close() {
        store.stop()
        search.clear()
        client.close()
    }
}

/** Shared SDK editor for the app's single-line text fields. */
internal class TextEditorScreen(
    activity: SealedLightActivity,
    private val title: String,
    private val initial: String,
) : NativeScreen<String>(activity) {
    @Composable
    override fun Content() = EditorContent(title, initial, onBack = { goBack(null) }) {
        goBack(it)
        null
    }
}

private class WeightEditorScreen(
    activity: SealedLightActivity,
    private val draft: WeightDraft,
) : NativeScreen<Double>(activity) {
    @Composable
    override fun Content() = EditorContent(
        "Weight (${draft.display.weightUnit})",
        draft.initial,
        onSubmit = { text ->
            val kg = draft.parse(text)
            if (kg == null) {
                draft.display.invalidWeight
            } else {
                goBack(kg)
                null
            }
        },
        onBack = { goBack(null) },
    )
}

@Composable
private fun EditorContent(
    title: String,
    initial: String,
    onBack: () -> Unit,
    onSubmit: (String) -> String?,
) {
    val text = rememberTextFieldState(initial)
    val keyboard = rememberKeyboardOptions()
    var error by remember { mutableStateOf<String?>(null) }
    LightTheme(colors = LightThemeColors.Dark) {
        LightTextInputEditor(
            title = error ?: title,
            state = text,
            keyboardOptionsFlow = keyboard,
            singleLine = true,
            submitLabel = "SAVE",
            onSubmit = { error = onSubmit(it.toString()) },
            onBack = onBack,
            modifier = Modifier.fillMaxSize().background(LightThemeTokens.colors.background),
        )
    }
}